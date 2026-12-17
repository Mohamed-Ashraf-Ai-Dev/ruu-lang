// Run node's test runner one file at a time, and refuse to let a run that never reached its own
// summary read as a pass.
//
// `node --test` prints a per-file summary only when that file's process ends normally. A run killed
// by a shell timeout, an OOM kill or a shard that dies at minute 14 leaves behind the pass lines it
// had already printed and no summary - which reads exactly like a clean run. This wrapper requires
// both the summary and the exit status before it will call a file complete, and says which it is in
// one final line either way.
//
// ONE FILE PER CHILD, WITH A WALL CLOCK THE CHILD CANNOT OUTRUN. The per-test ceiling below is
// node's own --test-timeout, and node enforces it with an in-process timer: a test that spins in a
// synchronous loop never yields to it, so a 31-minute ceiling was passed by a run that sat in the
// same step for 174 minutes. Six runs and twelve lane jobs were cancelled on 2026-12-12 without ever
// learning which file they were in, because the step never ended and so never printed it.
//
// So each file gets its own child process, and the ceiling is a timer in THIS process, which is not
// the process that can hang. On expiry the child's whole process group gets SIGKILL - anything the
// test started, a compiler or an emulator, dies with it - the file is named, and the lane fails.
// A timeout implemented inside the thing that hangs is not a timeout.
//
//   node tests/run-tests.mjs tests/*.test.js
//   node tests/run-tests.mjs tests/backend-wasm.test.js -- --test-reporter=tap
//   RUU_TEST_FILE_TIMEOUT_S=600 node tests/run-tests.mjs tests/*.test.js
//
// Exit 0 only for a complete, fully passing run.
import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';

const argv = process.argv.slice(2);
const split = argv.indexOf('--');
const nodeFlags = split === -1 ? [] : argv.slice(split + 1);
const files = split === -1 ? argv : argv.slice(0, split);
if (files.length === 0) {
  console.error('usage: node tests/run-tests.mjs <test-file...> [-- <node --test flags>]');
  process.exit(2);
}

// The lane records the paths it asked for, so refuse a path that Node would skip
// before starting any tests. The aggregate still checks the union of both lists.
const refused = files.flatMap((file) => {
  try {
    const stat = statSync(file, { throwIfNoEntry: false });
    if (!stat) return [`${file} (missing)`];
    if (!stat.isFile()) return [`${file} (not a file)`];
    accessSync(file, constants.R_OK);
    return [];
  } catch (error) {
    return [`${file} (unreadable: ${error.code})`];
  }
});
if (refused.length) {
  console.error(`RUU-RUN: INCOMPLETE - ${refused.length} of ${files.length} requested test paths refused: ${refused.join(', ')}`);
  process.exit(2);
}

// NODE_TEST_CONTEXT makes a nested `node --test` report to its parent instead of printing its own
// summary, so a test that spawns this wrapper would see no summary and call a good run incomplete.
const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;

// POISON WHAT WE FREE, FOR EVERY FILE, NOT ONLY THE ONES THAT ASKED FOR IT. MALLOC_PERTURB_ makes
// glibc overwrite a block with a byte pattern when it is freed, so a use-after-free READ returns
// garbage instead of the value that used to be there. Every fixture in this suite asserts its
// program's own printed answer beside the leak slope, so with the pattern set a stale read stops
// being invisible and becomes a wrong number in a test that was already checking.
//
// It is weaker than AddressSanitizer and the limits are worth stating: only blocks libc owns (a Ruu
// block carved from its own arena is invisible), and it catches a read after a FREE, not a read
// after the block was reused. It needs no compiler and no instrumentation, which is why it runs
// here and ASAN does not - zig 0.17.1 ships no ASAN runtime and this box has no clang.
//
// A file that wants its own value still wins: an explicit MALLOC_PERTURB_ in the environment is
// left alone, and `RUU_NO_PERTURB=1` turns it off for a bisect.
if (!env.MALLOC_PERTURB_ && process.env.RUU_NO_PERTURB !== '1') env.MALLOC_PERTURB_ = '165';

// A PER-TEST CEILING, sized from the slowest single file on record rather than from a round number.
// tools/test-lane-weights.json has tests/conformance-sweep.test.js at 623.0 s, so three times that is
// 1,869 s: three rather than two because a shared runner's variance on a 623 s file is not small, and
// a ceiling that fires on a working file is the class of red this project spent a day removing. It
// stays even though it cannot fire on a synchronous hang, because it does fire on the asynchronous
// ones and costs nothing.
const TEST_TIMEOUT_MS = 1869000;
if (!nodeFlags.some((f) => f.startsWith('--test-timeout'))) {
  nodeFlags.push(`--test-timeout=${TEST_TIMEOUT_MS}`);
}

// THE WALL CLOCK, enforced from here. Three times the slowest file again, for the same reason, and
// overridable so a lane can tighten it without touching this file.
const FILE_CEILING_S = Number(env.RUU_TEST_FILE_TIMEOUT_S || 1800);
const FILE_CEILING_MS = FILE_CEILING_S * 1000;

let totalTests = 0;
let totalFails = 0;
const timedOut = [];
const incomplete = [];

function runOne(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...nodeFlags, file], {
      stdio: ['inherit', 'pipe', 'inherit'],
      env,
      // Own process group, so the kill below reaches everything this file started rather than only
      // the node process that is holding the runner's output hostage.
      detached: true,
    });
    let tail = '';
    let killedForTime = false;
    const timer = setTimeout(() => {
      killedForTime = true;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
      }
    }, FILE_CEILING_MS);
    child.stdout.on('data', (chunk) => {
      process.stdout.write(chunk);
      tail = (tail + chunk.toString()).slice(-16384);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      if (killedForTime) {
        timedOut.push(file);
        process.stdout.write(
          `RUU-RUN: TIMEOUT ${file} after ${secs}s, ceiling ${FILE_CEILING_S}s. ` +
            `Killed from outside the child, so this is the file that hung; nothing it printed above is a pass.\n`,
        );
        resolve();
        return;
      }
      const tests = tail.match(/^# tests (\d+)$/m);
      const fails = tail.match(/^# fail (\d+)$/m);
      if (tests) totalTests += Number(tests[1]);
      if (fails) totalFails += Number(fails[1]);
      const complete = code === 0 && tests !== null && fails !== null && fails[1] === '0';
      if (complete) {
        process.stdout.write(`RUU-RUN: ok ${file} - ${tests[1]} tests, 0 fail, ${secs}s\n`);
      } else {
        incomplete.push(file);
        const why = signal ? `killed by ${signal}` : `exit ${code}`;
        process.stdout.write(
          `RUU-RUN: INCOMPLETE ${file} - ${why}; ${tests ? `${tests[1]} tests` : 'no summary line'}, ` +
            `${fails ? `${fails[1]} fail` : 'no fail line'}. Nothing above this line is a pass for that file.\n`,
        );
      }
      resolve();
    });
  });
}

process.stdout.write(
  `RUU-RUN: ${files.length} files asked, ceiling ${TEST_TIMEOUT_MS / 1000}s per test, ` +
    `${FILE_CEILING_S}s wall clock per file, one child per file\n`,
);
for (const f of files) {
  process.stdout.write(`RUU-RUN: start ${f}\n`);
  await runOne(f);
}

if (timedOut.length === 0 && incomplete.length === 0) {
  process.stdout.write(`RUU-RUN: COMPLETE - ${totalTests} tests, 0 fail, ${files.length} files asked\n`);
  process.exit(0);
}
process.stdout.write(
  `RUU-RUN: INCOMPLETE - ${totalTests} tests, ${totalFails} fail, ${files.length} files asked; ` +
    `${timedOut.length} timed out${timedOut.length ? ` (${timedOut.join(', ')})` : ''}, ` +
    `${incomplete.length} did not complete${incomplete.length ? ` (${incomplete.join(', ')})` : ''}. ` +
    `Nothing above this line is a pass.\n`,
);
process.exit(1);
