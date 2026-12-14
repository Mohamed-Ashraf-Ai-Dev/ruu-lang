// Run node's test runner and refuse to let a run that never reached its own summary read as a pass.
//
// `node --test` prints a per-file summary only when that file's process ends normally. A run killed
// by a shell timeout, an OOM kill or a shard that dies at minute 14 leaves behind the pass lines it
// had already printed and no summary - which reads exactly like a clean run. This wrapper requires
// both the summary and the exit status before it will call a run complete, and says which it is in
// one final line either way.
//
//   node tests/run-tests.mjs tests/*.test.js
//   node tests/run-tests.mjs tests/backend-wasm.test.js -- --test-reporter=tap
//
// Exit 0 only for a complete, fully passing run.
import { spawn } from 'node:child_process';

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
// a ceiling that fires on a working file is the class of red this project spent a day removing. The
// point is that a test which hangs now fails by name instead of being killed with the whole job.
const TEST_TIMEOUT_MS = 1869000;
if (!nodeFlags.some((f) => f.startsWith('--test-timeout'))) {
  nodeFlags.push(`--test-timeout=${TEST_TIMEOUT_MS}`);
}
console.log(`RUU-RUN: ${files.length} files asked, ceiling ${TEST_TIMEOUT_MS / 1000}s per test`);
for (const f of files) console.log(`RUU-RUN: start ${f}`);

const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...nodeFlags, ...files], {
  stdio: ['inherit', 'pipe', 'inherit'],
  env,
});
let tail = '';
// THE CASE COUNT IS READ OFF THE RUN ITSELF, not from a second run of the same files. Every suite
// that uses tests/helpers/cases.js prints `# cases <suite> <n> floor <floor>`; a suite that printed
// a count of zero, or a count under the floor it declared, is a pass over nothing and this refuses
// it here. Re-running the files through tools/zero-case-gate.mjs would enforce the same rule and
// double every lane's wall clock, and this lane already carries a 623 s file.
const caseLines = [];
child.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  const text = chunk.toString();
  tail = (tail + text).slice(-16384);
  // node's TAP reporter escapes a leading '#' printed by a test, so the line arrives as '# \# cases'.
  for (const line of text.split('\n')) {
    const l = line.replace(/^# \\# cases /, '# cases ');
    if (l.startsWith('# cases ')) caseLines.push(l.trim());
  }
});
child.on('close', (code, signal) => {
  const tests = tail.match(/^# tests (\d+)$/m);
  const fails = tail.match(/^# fail (\d+)$/m);
  // A pass over zero cases measured nothing, whatever the TAP says.
  const refused = [];
  for (const line of caseLines) {
    const m = /^# cases (\S+) (\d+) floor (\d+)/.exec(line);
    if (!m) continue;
    const n = Number(m[2]);
    const floor = Number(m[3]);
    if (n === 0 || n < floor) refused.push(`${m[1]} executed ${n} case(s), floor ${floor}`);
  }
  const reported = new Set(caseLines.map((l) => (/^# cases (\S+)/.exec(l) || [])[1]).filter(Boolean));
  const silent = files.length - reported.size;
  const complete = code === 0 && tests !== null && fails !== null && fails[1] === '0' && refused.length === 0;
  const counted = `RUU-RUN: case counts - ${reported.size} of ${files.length} files reported one, ${silent} did not (a file that reports no count is not yet refused at lane level: only the suites that adopted tests/helpers/cases.js print one)\n`;
  if (complete) {
    process.stdout.write(counted);
    process.stdout.write(`RUU-RUN: COMPLETE - ${tests[1]} tests, 0 fail, ${files.length} files asked\n`);
    process.exit(0);
  }
  process.stdout.write(counted);
  if (refused.length) {
    process.stdout.write(`RUU-RUN: REFUSED - a pass over zero cases measures nothing: ${refused.join('; ')}\n`);
  }
  const why = signal ? `killed by ${signal}` : `exit ${code}`;
  process.stdout.write(
    `RUU-RUN: INCOMPLETE - ${why}; ${tests ? `${tests[1]} tests` : 'no summary line'}, ` +
      `${fails ? `${fails[1]} fail` : 'no fail line'}, ${files.length} files asked. ` +
      `Nothing above this line is a pass.\n`,
  );
  process.exit(1);
});
