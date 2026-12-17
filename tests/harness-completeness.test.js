import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

function assertRefused(path, reason) {
  const r = runWrapper(['tests/fixtures/run-passes.test.js', path]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /1 of 2 requested test paths refused/);
  assert.ok(r.stderr.includes(`${path} (${reason}`), r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, /TAP version|RUU-RUN: start|RUU-RUN: COMPLETE/);
}

test('a mixed inventory with an absent path is refused before any test starts', () => {
  assertRefused('tests/fixtures/run-wrapper-intentionally-absent.test.js', 'missing)');
});

test('a directory is not a test file', () => {
  assertRefused('tests/fixtures', 'not a file)');
});

test('an unreadable file is refused before any test starts', {
  skip: process.getuid?.() === 0 ? 'root can read a file with mode 000' : false,
}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-unreadable-'));
  try {
    const path = join(dir, 'unreadable.test.js');
    writeFileSync(path, 'throw new Error("must not run")\n');
    chmodSync(path, 0o000);
    assertRefused(path, 'unreadable:');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
