import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

function runWrapper(files) {
  return spawnSync(process.execPath, ['tests/run-tests.mjs', ...files], { encoding: 'utf8', timeout: 120000 });
}

test('a run killed part-way is not reported as passes', () => {
  const r = runWrapper(['tests/fixtures/run-dies-midway.test.js']);
  assert.notEqual(r.status, 0, `a run with no summary exited 0; stdout:\n${r.stdout}`);
  assert.match(r.stdout, /RUU-RUN: INCOMPLETE/, r.stdout);
});

test('a complete passing run is reported complete', () => {
  const r = runWrapper(['tests/fixtures/run-passes.test.js']);
  assert.equal(r.status, 0, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
  assert.match(r.stdout, /RUU-RUN: COMPLETE - 2 tests, 0 fail/, r.stdout);
});
