// exitAfterDrain is the one place that decides what code the process leaves with, and the rule it
// carries is "a failure already recorded in process.exitCode wins over the code passed in". These
// three cases pin that rule in the helper itself, in a child process each, so the call sites that
// substitute `await exitAfterDrain(code)` for `process.exit(code)` rest on a tested contract rather
// than on a reading of the code. What is tested here is the helper; the substitution at each call
// site is reasoning from that contract plus the fact that the call site no longer discards
// process.exitCode. Both halves are named in the commit message so the next reader knows which is
// which.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const helper = new URL('../compiler/tools/internal-error.js', import.meta.url).pathname;

function child(body) {
  const src = `import { exitAfterDrain } from ${JSON.stringify(helper)};\n${body}\n`;
  return spawnSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8' });
}

test('a recorded failure wins over the code passed in', () => {
  const r = child('process.exitCode = 1; await exitAfterDrain(0);');
  assert.equal(r.status, 1, r.stderr);
});

test('with nothing recorded the passed code is the exit code', () => {
  const r = child('await exitAfterDrain(0);');
  assert.equal(r.status, 0, r.stderr);
});

test('the recorded code is kept, not replaced by the passed one', () => {
  const r = child('process.exitCode = 3; await exitAfterDrain(0);');
  assert.equal(r.status, 3, r.stderr);
});
