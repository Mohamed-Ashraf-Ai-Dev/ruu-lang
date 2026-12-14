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
import { readFileSync } from 'node:fs';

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

// POISON THE BLOCKS THE RUNTIME FREES, FOR EVERY FILE THAT DOES NOT COUNT BLOCKS.
// MALLOC_PERTURB_ does not reach them. On glibc 2.35 a chunk is perturbed only when it is not going
// to a tcache bin, so every block of about 1032 bytes or less - every string, enum box and clone
// payload this compiler frees - kept its old bytes and a stale read returned them as if nothing had
// happened. Measured on this toolchain: 32, 64, 200 and 1000 bytes read back 0x41 after free under
// MALLOC_PERTURB_=165, while 4000 and 70000 read back 0xa5. RUU_POISON_FREE=1 makes ruu_rt_free fill the block with 0xA5 and hold it out
// of the allocator for a bounded window, so the same stale read now returns poisoned bytes.
//
// THE COUNTER FILES ARE EXCLUDED, and the exclusion is read from the file rather than from a list
// that drifts: a file that preloads a block counter would see up to 4096 blocks still held out of
// the allocator as LIVE, which is exactly the number those files assert. Everything else gets it.
//
// Opt-outs: an explicit RUU_POISON_FREE in the environment wins, and RUU_NO_POISON=1 turns it off
// for a bisect.
//
// WHAT IT IS NOT: it makes a stale read VISIBLE, it does not REPORT it. A read leaves no trace in
// the block, so what a caught defect looks like is a fixture printing the wrong answer, not an
// address and a call site. And reuse ends the evidence - once the window wraps, the block is really
// freed and its bytes are the allocator's again.
const counterFile = (f) => {
  try { return /mtrack_live|mtrack_site|livelog|dfree\.c/.test(readFileSync(f, 'utf8')); } catch { return true; }
};
const wantPoison = process.env.RUU_NO_POISON !== '1' && !process.env.RUU_POISON_FREE;
const plainFiles = files.filter((f) => !counterFile(f));
const counterFiles = files.filter(counterFile);
const groups = [];
if (plainFiles.length) {
  groups.push({ label: wantPoison ? 'poisoned' : 'unpoisoned', files: plainFiles, env: wantPoison ? { ...env, RUU_POISON_FREE: '1' } : { ...env } });
}
if (counterFiles.length) groups.push({ label: 'counter', files: counterFiles, env: { ...env } });
for (const g of groups) console.log(`RUU-RUN: group ${g.label}, ${g.files.length} files`);

const runGroup = (g) => new Promise((resolve) => {
  const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...nodeFlags, ...g.files], {
    stdio: ['inherit', 'pipe', 'inherit'],
    env: g.env,
  });
  let tail = '';
  child.stdout.on('data', (chunk) => {
    process.stdout.write(chunk);
    tail = (tail + chunk.toString()).slice(-16384);
  });
  child.on('close', (code, signal) => {
    const tests = tail.match(/^# tests (\d+)$/m);
    const fails = tail.match(/^# fail (\d+)$/m);
    const complete = code === 0 && tests !== null && fails !== null && fails[1] === '0';
    resolve({ g, complete, code, signal, tests, fails });
  });
});

const results = [];
for (const g of groups) results.push(await runGroup(g));

const totalTests = results.reduce((n, r) => n + (r.tests ? Number(r.tests[1]) : 0), 0);
const bad = results.filter((r) => !r.complete);
if (bad.length === 0) {
  process.stdout.write(`RUU-RUN: COMPLETE - ${totalTests} tests, 0 fail, ${files.length} files asked\n`);
  process.exit(0);
}
for (const r of bad) {
  const why = r.signal ? `killed by ${r.signal}` : `exit ${r.code}`;
  process.stdout.write(
    `RUU-RUN: INCOMPLETE - group ${r.g.label}: ${why}; ${r.tests ? `${r.tests[1]} tests` : 'no summary line'}, ` +
      `${r.fails ? `${r.fails[1]} fail` : 'no fail line'}, ${r.g.files.length} files asked. ` +
      `Nothing above this line is a pass.\n`,
  );
}
process.exit(1);
