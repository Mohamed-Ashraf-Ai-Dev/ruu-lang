// tools/tap-failures.mjs exists because the two-lane gate could name a failing test and not its
// assertion: run 48315230747 at 25af75cd went red on tests/device_camera_loop.test.js with three
// failures and the run could not say what any of them asserted, so the only way to read the red was
// to re-run the file locally, which failed differently.
//
// These tests drive the tool over TAP shaped like node's own reporter produces, so a change to the
// parsing is a change to a test rather than a silent change to what a red run says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tool = join(root, 'tools/tap-failures.mjs');
const dir = mkdtempSync(join(tmpdir(), 'ruu-tapfail-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// One failing test and one passing test in the same file, with the YAML block node writes: the
// location carries the file, which is the field the old gate never read.
const ONE_FAIL = `TAP version 13
# Subtest: a passing case
ok 1 - a passing case
  ---
  duration_ms: 0.5
  type: 'test'
  ...
# Subtest: a disconnect is not counted as a connect
not ok 2 - a disconnect is not counted as a connect
  ---
  duration_ms: 0.6
  type: 'test'
  location: '/w/tests/device_camera_loop.test.js:1234:1'
  failureType: 'testCodeFailure'
  error: |-
    Expected values to be strictly equal:

    '60' !== ''

  code: 'ERR_ASSERTION'
  name: 'AssertionError'
  expected: ''
  actual: '60'
  operator: 'strictEqual'
  stack: |-
    TestContext.<anonymous> (file:///w/tests/device_camera_loop.test.js:1234:39)
  ...
1..2
# tests 2
# pass 1
# fail 1
RUU-RUN: INCOMPLETE - exit 1; 2 tests, 1 fail. Nothing above this line is a pass.
`;

const ALL_PASS = `TAP version 13
ok 1 - a passing case
  ---
  duration_ms: 0.5
  type: 'test'
  ...
1..1
# tests 1
# pass 1
# fail 0
RUU-RUN: COMPLETE - 1 tests, 0 fail
`;

function run(args) {
  const r = spawnSync('node', [tool, ...args], { encoding: 'utf8' });
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

test('a failing test is reported with its file, its name and the assertion it made', () => {
  const tap = join(dir, 'one-fail.tap');
  writeFileSync(tap, ONE_FAIL);
  const files = join(dir, 'one-fail.files');
  writeFileSync(files, 'tests/device_camera_loop.test.js\n');
  const r = run([tap, '--files', files]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^# 1 failing test\(s\) in 1 file\(s\)/, 'the count is stated');
  assert.match(r.out, /^FILE tests\/device_camera_loop\.test\.js$/m, 'the file comes from the location field');
  assert.match(r.out, /^ {2}FAIL a disconnect is not counted as a connect \(line 1234\)$/m);
  assert.match(r.out, /^ {7}expected: ''$/m, 'the expected value is quoted so an empty string is visible');
  assert.match(r.out, /^ {7}actual: {3}'60'$/m);
  assert.match(r.out, /^ {7}operator: strictEqual$/m);
  assert.match(r.out, /RUU-RUN: INCOMPLETE/, 'the wrapper line is carried, because it says the run did not finish');
  assert.doesNotMatch(r.out, /NOTE this file is not in the lane/, 'the file is in the lane list, so there is no disagreement to report');
});

test('a TAP with no failures says so instead of printing an empty report that reads like one', () => {
  const tap = join(dir, 'all-pass.tap');
  writeFileSync(tap, ALL_PASS);
  const r = run([tap]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^# 0 failing test\(s\) in 0 file\(s\)/m);
  assert.match(r.out, /no failing test in this TAP/);
});

test('a missing TAP is named, not silently empty', () => {
  const r = run([join(dir, 'never-written.tap')]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /no TAP file at .*never-written\.tap, so this lane's failures cannot be named/);
});

test('a failure in a file the lane did not run is flagged, because the TAP and the list disagree', () => {
  const tap = join(dir, 'wrong-file.tap');
  writeFileSync(tap, ONE_FAIL);
  const files = join(dir, 'wrong-file.files');
  writeFileSync(files, 'tests/some_other.test.js\n');
  const r = run([tap, '--files', files]);
  assert.match(r.out, /NOTE this file is not in the lane's own list/);
});
