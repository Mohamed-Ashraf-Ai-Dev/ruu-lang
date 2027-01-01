// The empty-file rule in tools/skip-gate.mjs: a test file that registers no cases runs green.
//
// node reports such a file as ONE PASSING TEST named after the file itself, exit 0, with no skip
// line - so a skip gate, which keys on skip lines, sees nothing to object to, and a whole file of
// coverage can stop running while the lane reads green. This file pins the rule from both sides:
// the same gate over node's own output from a file that registered nothing goes red, and over
// node's own output from a file that registered its cases goes green. One alone would prove the
// gate fires; only the pair proves it discriminates.
//
// THE TAP IS NODE'S, NOT THIS FILE'S. tests/fixtures/no_tests/registers_nothing.test.js is a real
// test file whose only case sits behind a false condition; node is run on it here and the bytes it
// prints are what the gate reads. A hand-written TAP string would only prove the gate matches text
// the test itself wrote, which is the defect class this whole item is about.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GATE = join(ROOT, 'tools', 'skip-gate.mjs');
const FIXTURE = 'tests/fixtures/no_tests/registers_nothing.test.js';

const work = () => mkdtempSync(join(tmpdir(), 'ruu-empty-gate-'));

// What node itself prints for a file, and whether node called it a pass. NODE_TEST_CONTEXT is
// removed because this test runs inside node's runner, which sets it for its children: a nested
// `node --test` that inherits it reports to the parent runner instead of printing TAP, and the
// harness would read an empty string and call it a pass.
function nodeTap(file) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { cwd: ROOT, encoding: 'utf8', env });
  return { tap: `${r.stdout}`, status: r.status };
}

// Runs the gate over a TAP body and the file list the lane was handed.
function gate(tapText, files) {
  const d = work();
  const tapPath = join(d, 'lane.tap');
  writeFileSync(tapPath, tapText);
  const args = [GATE, tapPath];
  if (files !== null) {
    const listPath = join(d, 'lane.files');
    writeFileSync(listPath, files.map((f) => `${f}\n`).join(''));
    args.push('--files', listPath);
  }
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CI: '1' } });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

test('node calls a file that registers nothing one passing test, and the gate calls it red', () => {
  const { tap, status } = nodeTap(FIXTURE);
  // The defect, recorded from the runner that has it: exit 0, one pass, no skip line anywhere. If
  // node ever changes this shape the gate's rule has to change with it, so the test says so here
  // rather than failing somewhere else with a puzzle.
  assert.equal(status, 0, `node no longer exits 0 on a file that registers nothing:\n${tap}`);
  assert.match(tap, /^# pass 1$/m, `node no longer reports one pass for it:\n${tap}`);
  assert.doesNotMatch(tap, /# SKIP/, 'a skip line would mean the skip gate could see it, and it cannot');
  const r = gate(tap, [FIXTURE]);
  assert.equal(r.status, 1, `expected the gate to fail the lane, it exited ${r.status}:\n${r.out}`);
  assert.match(r.out, /registered NO TESTS/);
  assert.ok(r.out.includes(FIXTURE), `expected the gate to name ${FIXTURE}, it said:\n${r.out}`);
});

test('the same gate passes a file that registered its cases, and says how many entries it read', () => {
  const d = work();
  const file = join(d, 'two_cases.test.js');
  writeFileSync(file, `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('first case', () => { assert.equal(1, 1); });\ntest('second case', () => { assert.equal(2, 2); });\n`);
  const { tap, status } = nodeTap(file);
  assert.equal(status, 0, tap);
  const r = gate(tap, [file]);
  assert.equal(r.status, 0, `expected the gate to pass a real file, it exited ${r.status}:\n${r.out}`);
  assert.match(r.out, /read 2 top-level entries across 1 lane file\(s\), against 1 file\(s\) this lane was asked to run/);
});

test('a test whose NAME is a path does not trip the rule when that path is not in the list', () => {
  // The false positive the set lookup exists to avoid: an assertion about file handling names a
  // path, and a rule that matched on the name would read it as a file that registered nothing.
  const r = gate(`TAP version 13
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
  const r = gate(`TAP version 13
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

test('a listed file that failed before it registered anything is red too, and says which way', () => {
  // `not ok` with the file as the test name is the other way node reports that nothing inside the
  // file ran: it threw on load. The lane is already red on that line, but the gate names the file
  // and the difference, so the reader is not sent to look for a missing case in a file that never
  // parsed.
  const r = gate(`TAP version 13
# Subtest: tests/broken_on_load.test.js
not ok 1 - tests/broken_on_load.test.js
  ---
  duration_ms: 1.0
  type: 'test'
  ...
1..1
# tests 1
# pass 0
# fail 1
`, ['tests/broken_on_load.test.js']);
  assert.equal(r.status, 1, `expected the gate to fail, it exited ${r.status}:\n${r.out}`);
  assert.match(r.out, /registered NO TESTS/);
  assert.match(r.out, /as a failure/);
});

test('lane TAP with no file list is refused, not audited halfway', () => {
  // The alternative - audit the skips, skip the case count, exit 0 - is the shape of the defect one
  // level up, so the gate refuses rather than reporting a lane it could only half-read.
  const { tap } = nodeTap(FIXTURE);
  const r = gate(tap, null);
  assert.equal(r.status, 2, `expected the gate to refuse, it exited ${r.status}:\n${r.out}`);
  assert.match(r.out, /without --files/);
});
