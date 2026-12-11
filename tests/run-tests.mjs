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
import { spawnSync } from 'node:child_process';
import { verdict } from '../tools/test-run-verdict.mjs';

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

// A PER-TEST CEILING, sized from the slowest single file on record rather than from a round number.
// tools/test-lane-weights.json has tests/conformance-sweep.test.js at 623.0 s, so three times that is
// 1,869 s: three rather than two because a shared runner's variance on a 623 s file is not small, and
// a ceiling that fires on a working file is the class of red this project spent a day removing. The
// point is that a test which hangs now fails by name instead of being killed with the whole job.
const TEST_TIMEOUT_MS = 1869000;
if (!nodeFlags.some((f) => f.startsWith('--test-timeout'))) {
  nodeFlags.push(`--test-timeout=${TEST_TIMEOUT_MS}`);
}
// ONE FILE PER PROCESS, because a single child that is asked for 78 files and reports results for
// none of them used to print "COMPLETE - 0 tests, 0 fail, 78 files asked": a batch that started and
// reported nothing read as a pass. The count of files that reported their own summary now has to
// match the count of files asked, and a batch with no results at all is red by name.
console.log(`RUU-RUN: ${files.length} files asked, ceiling ${TEST_TIMEOUT_MS / 1000}s per test`);
const results = [];
for (const f of files) {
  console.log(`RUU-RUN: start ${f}`);
  const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...nodeFlags, f], {
    encoding: 'utf8', env, timeout: TEST_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024,
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  process.stdout.write(r.stdout ?? '');
  if (r.stderr) process.stderr.write(r.stderr);
  const t = out.match(/^# tests (\d+)$/m);
  const fa = out.match(/^# fail (\d+)$/m);
  results.push(t && fa ? { file: f, reported: true, tests: Number(t[1]), fail: Number(fa[1]) } : { file: f, reported: false });
}
const v = verdict(files.length, results);
if (v.complete) {
  const zero = v.empty.length ? ` (${v.empty.length} file(s) reported 0 tests: ${v.empty.join(', ')})` : '';
  process.stdout.write(`RUU-RUN: COMPLETE - ${v.tests} tests, 0 fail, ${files.length} files asked${zero}\n`);
  process.exit(0);
}
process.stdout.write(
  `RUU-RUN: INCOMPLETE - ${v.why.join('; ')}; ${v.tests} tests, ${files.length} files asked. ` +
    `Nothing above this line is a pass.\n`,
);
process.exit(1);
