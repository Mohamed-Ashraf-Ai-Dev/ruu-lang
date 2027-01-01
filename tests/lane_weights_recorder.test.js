// THE RECORDER REFUSES A NUMBER THE RUN DID NOT MEASURE.
//
// The weights table decides a lane's cap per file, and 483 of its 484 numbers came from one run with
// no per-file evidence kept - tests/std_llvm.test.js carries 12.6 s there against a 280 s measurement,
// and the file skips its cases when zig is missing, so a number in that table can be a file that did
// no work. tools/record-lane-weights.mjs is the thing that stops that happening again: it records a
// weight only from a per-file record whose verdict is COMPLETE and whose skipped is 0.
//
// This test is the refusal, on synthetic artifacts, because the refusal is the whole point.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (args) => spawnSync(process.execPath, [join(root, 'tools', 'record-lane-weights.mjs'), ...args], { encoding: 'utf8' });

function artifact(files) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-weights-'));
  const p = join(d, 'walk.json');
  writeFileSync(p, JSON.stringify({ lane: 0, files }));
  return { path: p, done: () => rmSync(d, { recursive: true, force: true }) };
}

test('a file that completed with no skips is a weight; a killed or skipping file is refused', () => {
  const a = artifact([
    { file: 'tests/a.test.js', secs: 11, complete: true, skipped: 0, verdict: 'RUU-RUN: COMPLETE - ok' },
    { file: 'tests/b.test.js', secs: 9, complete: true, skipped: 2, verdict: 'RUU-RUN: COMPLETE - ok skipped=2' },
    { file: 'tests/c.test.js', secs: 300, complete: false, skipped: 0, verdict: 'RUU-RUN: NOT JUDGED - killed at its cap' },
  ]);
  const r = run(['--from', a.path, '--run', '1', '--job', '2']);
  a.done();
  assert.equal(r.status, 0, 'one file is re-derivable, so the run is not a failure: refusing the whole table for one skipping file would make the recorder impossible to satisfy');
  assert.match(r.stdout, /NOT RE-DERIVED tests\/b\.test\.js: skipped 2 case\(s\)/, 'the skipping file is named and the reason names the skip');
  assert.match(r.stdout, /NOT RE-DERIVED tests\/c\.test\.js: verdict is not COMPLETE/, 'the killed file is named and the reason names the verdict');
  assert.match(r.stdout, /its old weight is kept/, 'a refused file keeps its old weight rather than losing it');
  assert.match(r.stdout, /1 file\(s\) re-derived, 2 not re-derived/, 'exactly one file is re-derived and the count says so');
  assert.match(r.stdout, /RE-DERIVED tests\/a\.test\.js 11s/, 'the re-derived file is listed with its seconds');
});

test('a run that is not named is refused, because a weight with no run cannot be checked', () => {
  const a = artifact([{ file: 'tests/a.test.js', secs: 11, complete: true, skipped: 0, verdict: 'RUU-RUN: COMPLETE - ok' }]);
  const r = run(['--from', a.path]);
  a.done();
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--run <id> is required/);
});

test('a clean artifact records and exits 0', () => {
  const a = artifact([{ file: 'tests/a.test.js', secs: 11, complete: true, skipped: 0, verdict: 'RUU-RUN: COMPLETE - ok' }]);
  const r = run(['--from', a.path, '--run', '1', '--job', '2']);
  a.done();
  assert.equal(r.status, 0, `a clean artifact must exit 0:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /1 file\(s\) re-derived, 0 not re-derived/);
});

test('a run that re-derived nothing is a failure, because a table written from it would be guesses', () => {
  const a = artifact([{ file: 'tests/x.test.js', secs: 300, complete: false, skipped: 0, verdict: 'RUU-RUN: NOT JUDGED - killed at its cap' }]);
  const r = run(['--from', a.path, '--run', '1']);
  a.done();
  assert.equal(r.status, 2, 'nothing usable must exit 2: the artifact is wrong or the whole lane skipped');
  assert.match(r.stdout, /0 file\(s\) re-derived, 1 not re-derived/);
});

test('the output says how many files the walk saw against how many the table holds', () => {
  // The row's own complaint: 484 weights, no per-file record, and one known-wrong number (std_llvm at
  // 12.6 s against a measured 280 s). A table that covers part of the pool is not a wrong table, but a
  // reader must be told which part - so the pair is printed on every run, and the count is the
  // artifact's, not a constant.
  const three = artifact([
    { file: 'tests/a.test.js', secs: 11, complete: true, skipped: 0, verdict: 'RUU-RUN: COMPLETE - ok' },
    { file: 'tests/b.test.js', secs: 9, complete: true, skipped: 2, verdict: 'RUU-RUN: COMPLETE - ok skipped=2' },
    { file: 'tests/c.test.js', secs: 300, complete: false, skipped: 0, verdict: 'RUU-RUN: NOT JUDGED - killed at its cap' },
  ]);
  const r3 = run(['--from', three.path, '--run', '1']);
  three.done();
  assert.equal(r3.status, 0, r3.stderr);
  assert.match(r3.stdout, /files seen in the artifact\(s\): 3; the weight table holds \d+; \d+ seen file\(s\) have no weight and \d+ weighted file\(s\) were not in this run/,
    'the coverage pair is not printed, so a reader cannot tell what the table covers');

  const one = artifact([{ file: 'tests/a.test.js', secs: 11, complete: true, skipped: 0, verdict: 'RUU-RUN: COMPLETE - ok' }]);
  const r1 = run(['--from', one.path, '--run', '1']);
  one.done();
  assert.equal(r1.status, 0, r1.stderr);
  assert.match(r1.stdout, /files seen in the artifact\(s\): 1;/, 'the count is the artifact\'s, not a constant: one file in, one file seen');
});
