// The runner used to call a file with no tests a pass: `# tests 0` with `# fail 0` and exit 0 met
// every condition it checked, so it printed "ok <file> - 0 tests, 0 fail". That is a green over an
// absence, the same defect as a check that passes when its subject is missing, and it is the reason
// tests/run-tests.mjs grew the EMPTY outcome.
//
// These cases drive the real runner as a child process against two fixtures: one that declares
// nothing, which must come back as EMPTY and non-zero, and one that declares a single passing test,
// which must still come back ok. The second case is what stops this from being a change that reds
// everything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const runner = join(root, 'tests', 'run-tests.mjs');
const fixture = (name) => join('tests', 'fixtures', 'harness', name);
const run = (name) => spawnSync(process.execPath, [runner, fixture(name)], { cwd: root, encoding: 'utf8' });
const out = (r) => `${r.stdout ?? ''}${r.stderr ?? ''}`;

test('a file that declares no tests is EMPTY and fails the run', () => {
  const r = run('zero_tests.fixture.js');
  assert.notEqual(r.status, 0, `a file with no tests passed the runner (exit ${r.status}):\n${out(r)}`);
  assert.match(r.stdout, /RUU-RUN: EMPTY tests\/fixtures\/harness\/zero_tests\.fixture\.js - this file declared no tests and reported none/,
    `the runner did not say the file declared no tests:\n${out(r)}`);
  assert.doesNotMatch(r.stdout, /RUU-RUN: ok tests\/fixtures\/harness\/zero_tests\.fixture\.js/,
    `the runner still called the empty file ok:\n${out(r)}`);
});

test('a file with one passing test is still ok, so the refusal is about emptiness and not about files', () => {
  const r = run('one_test.fixture.js');
  assert.equal(r.status, 0, `a file with one passing test failed the runner (exit ${r.status}):\n${out(r)}`);
  assert.match(r.stdout, /RUU-RUN: ok tests\/fixtures\/harness\/one_test\.fixture\.js - 1 tests, 0 fail/,
    `the runner did not report the passing file as ok:\n${out(r)}`);
});
