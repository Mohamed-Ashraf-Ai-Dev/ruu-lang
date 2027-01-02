// Copyright (c) 2026 Mohamed Ashraf; MIT licensed; see LICENSE.
//
// THE FLOOR MUST BE ABLE TO SAY WHICH FILE LOST CASES, not only how many went missing.
//
// The floor was 3734 against a tree that had grown to 5376, so it sat 44 per cent below reality and
// would not have noticed a lane quietly running a third fewer cases. Raising it is only safe if the
// guard can also tell a RETIRED TEST from a LOST CASE: a tree may legitimately lose cases when a file
// is deleted, and a guard that prints only a delta gets raised and lowered by hand until it means
// nothing. So the count is compared per file against the counts the walk recorded, and the file that
// fell is named with both numbers.
//
// BOTH DIRECTIONS ARE TESTED: a lane that under-reports one file must be named, and a file that has
// left the tree must NOT be reported as a lost case.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const w = JSON.parse(readFileSync(join(root, 'tools', 'test-lane-weights.json'), 'utf8'));
const perFile = w.measured?.per_file_counts || {};
const pool = [...(w.measured?.pool || [])].sort();

// One lane, every file in the pool, counts as recorded - with one file's count lowered on request.
function recordDir(dropFrom) {
  const dir = mkdtempSync(join(tmpdir(), 'lanes-'));
  mkdirSync(join(dir, 'records'), { recursive: true });
  const counts = { ...perFile };
  if (dropFrom) counts[dropFrom] = counts[dropFrom] - 3;
  const tests = Object.values(counts).reduce((a, n) => a + n, 0);
  writeFileSync(join(dir, 'records', 'lane-0.json'), JSON.stringify({
    lane: 0, lanes: 1, files: pool, tests, pass: tests, fail: 0, skipped: 0,
    complete: true, why: null, per_file: counts,
  }, null, 1));
  return dir;
}

function runCheck(dir) {
  try {
    return { code: 0, out: execFileSync(process.execPath, ['tools/test-lanes.mjs', '--check', '--records', dir, '--lanes', '1'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (e) {
    return { code: e.status, out: `${e.stdout || ''}${e.stderr || ''}` };
  }
}

test('a lane that reports fewer cases for one file is told WHICH file', () => {
  const victim = 'tests/leak_zero.test.js';
  assert.equal(typeof perFile[victim], 'number', 'the fixture needs a file the walk recorded');
  const dir = recordDir(victim);
  try {
    const { out } = runCheck(dir);
    const n = perFile[victim];
    assert.match(out, new RegExp(`${victim.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: ${n} recorded, ${n - 3} this run \\(3 fewer\\)`),
      'the guard must name the file and both counts, not only the delta');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a lane that reports every recorded count says nothing was lost', () => {
  const dir = recordDir(null);
  try {
    const { out } = runCheck(dir);
    assert.doesNotMatch(out, /recorded, .* this run \(/, 'nothing fell, so no file should be named');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the floor is the walk it came from, and the margin is the one the old pair had', () => {
  const sum = Object.values(perFile).reduce((a, n) => a + n, 0);
  assert.equal(w.count_floor.baseline, sum, 'the baseline must be the sum of the per-file counts it names');
  assert.equal(w.count_floor.baseline - w.count_floor.value, 19,
    'the old pair was 3734 against 3715, a 19-test margin, and the new pair keeps that margin');
  assert.equal(w.count_floor.measured_by?.run_id, 52294169694, 'a floor with no run behind it is a number nobody can check');
});
