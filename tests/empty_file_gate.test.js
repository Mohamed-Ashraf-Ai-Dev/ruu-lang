// The empty-file rule in tools/skip-gate.mjs: a test file that registers no tests runs green, and
// node names the FILE as the test when - and only when - nothing inside it registered. The gate
// fails the lane on that line, matched against the file list the lane was actually asked to run.
//
// The pair that matters is the first two cases: the same gate over a TAP from a file that registered
// nothing goes red, and over a TAP from a file that registered its cases goes green. One alone would
// prove the gate fires, not that it discriminates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('../tools/skip-gate.mjs', import.meta.url));

// Runs the gate over a TAP body and a file list, and hands back what it said.
function run(tap, files) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-empty-gate-'));
  const tapPath = join(dir, 'lane.tap');
  writeFileSync(tapPath, tap);
  const args = [gate, tapPath];
  if (files) {
    const listPath = join(dir, 'lane.files');
    writeFileSync(listPath, files.join('\n') + '\n');
    args.push('--files', listPath);
  }
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, CI: '1' } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

// The TAP node prints for a file that registered nothing: one top-level entry, the file itself.
const emptyTap = (file) => `TAP version 13
# Subtest: ${file}
ok 1 - ${file}
  ---
  duration_ms: 22.246905
  type: 'test'
  ...
1..1
# tests 1
# suites 0
# pass 1
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 27.619062
`;

// The TAP node prints for a file that registered two cases: the entries are the test names.
const realTap = `TAP version 13
# Subtest: a case that ran
ok 1 - a case that ran
  ---
  duration_ms: 1.009182
  type: 'test'
  ...
# Subtest: another case that ran
ok 2 - another case that ran
  ---
  duration_ms: 2.019182
  type: 'test'
  ...
1..2
# tests 2
# suites 0
# pass 2
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 27.619062
`;

test('a file that registered no tests turns the lane red, naming the file', () => {
  const file = 'tests/fixtures/no_tests/registers_nothing.test.js';
  const r = run(emptyTap(file), [file]);
  assert.equal(r.status, 1, `expected the gate to fail, it exited ${r.status}:\n${r.out}`);
  assert.match(r.out, /registered NO TESTS/);
  assert.ok(r.out.includes(file), `expected the gate to name ${file}, it said:\n${r.out}`);
});

test('the same gate passes a file that registered its cases', () => {
  const file = 'tests/some_real.test.js';
  const r = run(realTap, [file]);
  assert.equal(r.status, 0, `expected the gate to pass, it exited ${r.status}:\n${r.out}`);
  assert.match(r.out, /read 2 top-level entries/);
});

test('a test whose NAME is a path does not trip the rule when that path is not in the list', () => {
  // The false positive the rule is matched against the file list to avoid: an assertion about file
  // handling names a path, and a suffix match would read it as a file that registered nothing.
  const r = run(`TAP version 13
# Subtest: a missing test file is refused
ok 1 - tests/does_not_exist.test.js
  ---
  duration_ms: 1.0
  type: 'test'
  ...
1..1
# tests 1
# pass 1
# fail 0
# skipped 0
`, ['tests/some_real.test.js']);
  assert.equal(r.status, 0, `expected the gate to pass, it exited ${r.status}:\n${r.out}`);
});

test('an indented entry naming a file in the list is a subtest, not an empty file', () => {
  // Only an unindented entry means the file itself was the test. A nested one is a case inside it.
  const r = run(`TAP version 13
# Subtest: a suite
    ok 1 - tests/inner.test.js
1..1
# tests 1
# pass 1
# fail 0
# skipped 0
`, ['tests/inner.test.js']);
  assert.equal(r.status, 0, `expected the gate to pass, it exited ${r.status}:\n${r.out}`);
});

test('without a file list the gate says the empty-file rule did not run', () => {
  // A check that cannot see must say so rather than pass quietly.
  const r = run(emptyTap('tests/fixtures/no_tests/registers_nothing.test.js'), null);
  assert.equal(r.status, 0, `expected no failure without a list, it exited ${r.status}:\n${r.out}`);
  assert.match(r.out, /the empty-file rule did not run/);
});
