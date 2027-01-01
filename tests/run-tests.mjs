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
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { groupAlive } from './browser_group.mjs';

const argv = process.argv.slice(2);
const split = argv.indexOf('--');
const nodeFlags = split === -1 ? [] : argv.slice(split + 1);
const files = split === -1 ? argv : argv.slice(0, split);
if (files.length === 0) {
  console.error('usage: node tests/run-tests.mjs <test-file...> [-- <node --test flags>]');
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
let totalPasses = 0;
let totalSkips = 0;
const timedOut = [];
const incomplete = [];
const leftover = [];
// Files that ran and skipped EVERY test in them. Not failures - a backend that is not installed is
// a legitimate reason to skip - but they are counted and named, because a file that ran nothing
// must not be read as a file that passed.
const nothingRan = [];

// Kill every group this file created and wait, bounded, for them to be empty. The file's own group
// was created here (the child is spawned detached), so -pgid is a group this runner owns; the browser
// groups were created by tests/browser_group.mjs and recorded in the ledger for exactly this case.
async function reapFile(file, pgid, ledger) {
  const groups = [];
  try {
    for (const line of readFileSync(ledger, 'utf8').split('\n')) {
      const n = Number(line.trim());
      if (Number.isInteger(n) && n > 1 && !groups.includes(n)) groups.push(n);
    }
  } catch { /* no ledger means the file started no browser, or never wrote one */ }
  // Same test as the harness uses: a zombie is not a survivor, or a container's slow reaping would
  // report a teardown that worked as a leak.
  const alive = groupAlive;
  const kill = (g) => { try { process.kill(-g, 'SIGKILL'); } catch { /* ESRCH: already gone */ } };
  if (pgid) kill(pgid);
  for (const g of groups) kill(g);
  const deadline = Date.now() + 5000;
  for (;;) {
    const survivors = groups.filter(alive);
    if (pgid && alive(pgid)) survivors.push(pgid);
    if (survivors.length === 0) {
      try { unlinkSync(ledger); } catch { /* nothing to clean */ }
      return [];
    }
    if (Date.now() >= deadline) return survivors;
    await new Promise((r) => setTimeout(r, 50));
  }
}

function runOne(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    // A LEDGER OF THE BROWSER GROUPS THIS FILE CREATED. tests/browser_group.mjs spawns each Chrome
    // detached, which is what lets a test kill the browser's whole tree before it removes the
    // profile - and which also means a browser is NOT in the group this runner kills. So a file that
    // dies without reaching its own finally hook used to leave its browsers running: the group kill
    // below was aimed at the file's group, and the browser was never in it. The file writes each
    // browser pgid here and this runner reaps them by name after the child exits, however it exits.
    const ledger = join(tmpdir(), `ruu-browsers-${process.pid}-${files.indexOf(file)}.txt`);
    try { writeFileSync(ledger, ''); } catch { /* a missing ledger only costs the reap */ }
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...nodeFlags, file], {
      stdio: ['inherit', 'pipe', 'inherit'],
      env: { ...env, RUU_BROWSER_GROUPS: ledger },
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
    child.on('close', async (code, signal) => {
      clearTimeout(timer);
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      // Reap what this file started, on EVERY exit path and not only on the ceiling. The file's own
      // group goes first, then the browser groups it recorded: a browser is a group of its own, so
      // the file's group kill cannot reach it, and a browser left running holds the next file's box.
      const survivors = await reapFile(file, child.pid, ledger);
      if (survivors.length > 0) {
        leftover.push(file);
        process.stdout.write(
          `RUU-RUN: LEFTOVER ${file} - ${survivors.length} browser group(s) still alive after the file ` +
            `exited (${survivors.join(', ')}). Each one loads the next file's runner, so this is a ` +
            `failure and not a warning.\n`,
        );
      }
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
      // A SKIPPED TEST AND A PASSING TEST PRINTED THE SAME WORD, and the count that told them apart was
      // in the child's own summary and dropped by this reader. tests/agg_alias_borrow_kept.test.js sat
      // green on main for exactly this reason: the lane it ran in had no llvm backend, its test called
      // t.skip, node printed "# pass 0 / # skipped 1", and this line printed "ok <file> - 1 tests,
      // 0 fail" - the same line a file that ran and passed prints. It went red only when a lane change
      // moved it to a lane where the backend existed, and that was the first time it had ever run.
      // A word is not a count, so the counts are read here and printed below.
      const passes = tail.match(/^# pass (\d+)$/m);
      const skips = tail.match(/^# skipped (\d+)$/m);
      const num = (m) => (m ? Number(m[1]) : null);
      if (tests) totalTests += Number(tests[1]);
      if (fails) totalFails += Number(fails[1]);
      if (passes) totalPasses += Number(passes[1]);
      if (skips) totalSkips += Number(skips[1]);
      const complete = code === 0 && tests !== null && fails !== null && fails[1] === '0';
      // A FILE THAT DECLARED NO TESTS IS NOT A FILE THAT PASSED. `# tests 0` with `# fail 0` and exit 0
      // satisfies every other condition here, so it used to print "ok <file> - 0 tests, 0 fail" - a
      // green over an absence, which is the same defect as a check that passes when its subject is
      // missing. It is its own outcome because it needs its own sentence: the file is not broken and it
      // did not time out, it simply has nothing in it to be green about.
      // A FILE THAT DECLARED NO TESTS IS NOT A FILE THAT PASSED. Under `node --test <file>` the file
      // itself is counted as one test, so an empty file reports "# tests 1" and "ok 1 - <path>": the
      // count never reaches zero, and the absence shows up only as a top-level subtest named after the
      // file. Checking tests === 0 would therefore never fire. What fires is that shape - exactly one
      // top-level subtest, named the file - and the zero case is kept beside it because a runner that
      // does report zero must not pass either.
      const subtests = [...tail.matchAll(/^# Subtest: (.+)$/gm)].map((m) => m[1].trim());
      const onlyTheFile = subtests.length === 1 && (subtests[0] === file || subtests[0] === basename(file));
      const empty = complete && (tests[1] === '0' || onlyTheFile);
      // EVERY TEST SKIPPED IS ITS OWN OUTCOME, not an "ok". A file whose backend was missing ran
      // nothing, and the lane should still be green - skipping is legitimate - but the line must say
      // so, and the lane summary must count it, or the next person reads a green lane as coverage.
      const allSkipped = complete && !empty && num(skips) !== null && num(skips) === Number(tests[1]);
      const tally = `${tests[1]} tests, ${num(passes) ?? '?'} passed, ${num(skips) ?? '?'} skipped, ${num(fails) ?? '?'} fail`;
      if (complete && !empty && !allSkipped) {
        process.stdout.write(`RUU-RUN: ok ${file} - ${tally}, ${secs}s\n`);
      } else if (allSkipped) {
        nothingRan.push(file);
        process.stdout.write(
          `RUU-RUN: NOTHING RAN ${file} - ${tally}, ${secs}s. Every test in this file skipped, so it ` +
            `exercised nothing and this is not a pass for that file.\n`,
        );
      } else if (empty) {
        incomplete.push(file);
        process.stdout.write(
          `RUU-RUN: EMPTY ${file} - this file declared no tests and reported none` +
            `${onlyTheFile ? ` (its only subtest is the file itself: "${subtests[0]}")` : ''}, so there is ` +
            `nothing here to be green about. Nothing above this line is a pass for that file.\n`,
        );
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

if (timedOut.length === 0 && incomplete.length === 0 && leftover.length === 0) {
  process.stdout.write(
    `RUU-RUN: COMPLETE - ${totalTests} tests: ${totalPasses} passed, ${totalSkips} skipped, ${totalFails} fail, ` +
      `${files.length} files asked${nothingRan.length ? `, ${nothingRan.length} file(s) ran nothing (${nothingRan.join(', ')})` : ''}\n`,
  );
  process.exit(0);
}
process.stdout.write(
  `RUU-RUN: INCOMPLETE - ${totalTests} tests: ${totalPasses} passed, ${totalSkips} skipped, ${totalFails} fail, ` +
    `${files.length} files asked${nothingRan.length ? `, ${nothingRan.length} file(s) ran nothing (${nothingRan.join(', ')})` : ''}; ` +
    `${timedOut.length} timed out${timedOut.length ? ` (${timedOut.join(', ')})` : ''}, ` +
    `${incomplete.length} did not complete${incomplete.length ? ` (${incomplete.join(', ')})` : ''}, ` +
    `${leftover.length} left a browser group alive${leftover.length ? ` (${leftover.join(', ')})` : ''}. ` +
    `Nothing above this line is a pass.\n`,
);
process.exit(1);
