// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The gate has to be seen both ways in the tree, not only in a report: one fixture that runs nothing
// and is REFUSED, one that runs three cases and is accepted. A guard nobody has seen fire is not a
// guard, and a guard that refuses everything is not one either.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// A suite runs as a top-level run here too: inside a test the inherited NODE_TEST_CONTEXT makes the
// child emit no TAP of its own, which would make a working gate look like a refusing one.
const childEnv = { ...process.env };
delete childEnv.NODE_TEST_CONTEXT;
const gate = (file) => spawnSync(process.execPath, ['tools/zero-case-gate.mjs', file], { encoding: 'utf8', env: childEnv });

test('a suite that executed no case is refused, and the refusal names the count', () => {
  const r = gate('tests/fixtures/zero-case/empty.test.js');
  assert.equal(r.status, 1, `expected a refusal, got status ${r.status}: ${r.stdout}`);
  assert.match(r.stdout, /REFUSED tests\/fixtures\/zero-case\/empty\.test\.js: zero-case-empty executed 0 case\(s\), floor 0/);
});

test('a suite that executed real cases is accepted, and the run states the count', () => {
  const r = gate('tests/fixtures/zero-case/real.test.js');
  assert.equal(r.status, 0, `expected acceptance, got status ${r.status}: ${r.stdout}`);
  assert.match(r.stdout, /OK tests\/fixtures\/zero-case\/real\.test\.js: zero-case-real executed 3 case\(s\), floor 1/);
});

test('a suite that iterates with the default floor refuses at the loop, before any gate sees it', () => {
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'tests/fixtures/zero-case/throws.test.js'], { encoding: 'utf8', env: childEnv });
  assert.notEqual(r.status, 0, 'expected the suite itself to go red');
  const out = `${r.stdout}${r.stderr}`;
  assert.match(out, /zero-case-throws: this suite executed 0 case\(s\) and its floor is 1/);
});

test('a suite that reports no count at all is refused, because silence is not evidence', () => {
  const r = gate('tests/error_names_its_fix.test.js');
  assert.equal(r.status, 1, `expected a refusal for an unreporting suite, got ${r.status}`);
  assert.match(r.stdout, /REFUSED .*error_names_its_fix\.test\.js: the run reported no case count/);
});

test('a suite that skipped its cases is neither a pass nor a refusal, and it says which', () => {
  const r = gate('tests/fixtures/zero-case/skipped.test.js');
  assert.equal(r.status, 0, `expected the skip to be accepted as a skip, got ${r.status}: ${r.stdout}`);
  assert.match(r.stdout, /SKIPPED tests\/fixtures\/zero-case\/skipped\.test\.js: zero-case-skipped executed 0 case\(s\) and reported the skip/);
});
