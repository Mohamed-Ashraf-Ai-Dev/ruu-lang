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

const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...nodeFlags, ...files], {
  stdio: ['inherit', 'pipe', 'inherit'],
  env,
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
  if (complete) {
    process.stdout.write(`RUU-RUN: COMPLETE - ${tests[1]} tests, 0 fail\n`);
    process.exit(0);
  }
  const why = signal ? `killed by ${signal}` : `exit ${code}`;
  process.stdout.write(
    `RUU-RUN: INCOMPLETE - ${why}; ${tests ? `${tests[1]} tests` : 'no summary line'}, ` +
      `${fails ? `${fails[1]} fail` : 'no fail line'}. Nothing above this line is a pass.\n`,
  );
  process.exit(1);
});
