// Copyright (c) 2026 Mohamed Ashraf; MIT licensed; see LICENSE.
// THREE PROPERTIES THE WEIGHTS TABLE DID NOT HAVE, each one a defect that already bit.
//
// A NUMBER WITH NO DATE ON IT CANNOT BE TRUSTED EVEN WHERE IT IS RIGHT. Every weight in this table
// came from ONE run - run 48270267218 on 9 December - and that run FAILED. Nothing in the file said
// which file was measured when, so a stale entry could not be told from a fresh one: iter.test.js
// recorded 5.0 s against 39.09 s measured, and std_llvm.test.js recorded 12.6 s against 280 s, a 22x
// miss that sized a lane. `recorded_at` gives every weight its date and the run it came from.
//
// A ZERO IS NOT A MEASUREMENT. 69 of the 484 weights were 0, which the splitter read as "its time is
// inside a neighbour's figure, so the lane total stays exact" - a guess that the file costs nothing,
// and a guess that sizes a lane. A weight is now either a positive number or absent, and absent means
// UNKNOWN, which takes default_seconds. The files whose figure was a 0 are listed in `unmeasured`
// with the reason rather than being silently free.
//
// THE TABLE AND THE POOL MUST NOT DRIFT IN SILENCE. `seconds` named one file the measured pool did
// not, and the pool named 18 files `seconds` did not, and nothing failed: the splitter's fallback
// absorbed both. Every file in the pool is now either weighted or listed as unmeasured, every
// weighted file is in the pool or has an override explaining why not, and every key is a file that
// exists. A table that silently answers for a file that is gone is a table nobody can read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const w = JSON.parse(readFileSync(join(root, 'tools', 'test-lane-weights.json'), 'utf8'));
const seconds = w.seconds || {};
const recordedAt = w.recorded_at || {};
const unmeasured = w.unmeasured || {};
const pool = new Set(w.measured?.pool || []);
const overrides = w.measured?.overrides || {};

test('every weight is a positive number, because a zero is not a measurement', () => {
  const bad = Object.entries(seconds).filter(([, v]) => !(typeof v === 'number' && v > 0));
  assert.deepEqual(bad.map(([k, v]) => `${k}=${v}`), [],
    'a weight is a measurement or it is absent; a 0 sizes a lane on a guess');
});

test('every weight names a file that exists, and every pool file is weighted or declared unmeasured', () => {
  const ghosts = Object.keys(seconds).filter((f) => !existsSync(join(root, f)));
  assert.deepEqual(ghosts, [], 'weights naming files that are not in the tree');
  const ghostsUnmeasured = Object.keys(unmeasured).filter((f) => !existsSync(join(root, f)));
  assert.deepEqual(ghostsUnmeasured, [], 'unmeasured entries naming files that are not in the tree');

  const covered = new Set([...Object.keys(seconds), ...Object.keys(unmeasured)]);
  const uncovered = [...pool].filter((f) => !covered.has(f));
  assert.deepEqual(uncovered, [], 'pool files that are neither weighted nor declared unmeasured');

  // A weight for a file outside the measured pool is only legitimate when an override says why and
  // carries the run that measured it - that is how tests/width_fp.test.js got its figure.
  const outside = Object.keys(seconds).filter((f) => !pool.has(f));
  const unexplained = outside.filter((f) => !overrides[f] || !overrides[f].run_id);
  assert.deepEqual(unexplained, [], 'weights outside the measured pool with no override behind them');
});

test('every weight carries the date it was measured and the run it came from', () => {
  assert.deepEqual(Object.keys(recordedAt).sort(), Object.keys(seconds).sort(),
    'recorded_at must have one entry per weight, or a weight has no date');
  const bad = [];
  for (const [f, rec] of Object.entries(recordedAt)) {
    if (!rec || typeof rec.at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rec.at)) bad.push(`${f}: no ISO date`);
    else if (Number.isNaN(Date.parse(rec.at))) bad.push(`${f}: unparseable date ${rec.at}`);
    else if (Date.parse(rec.at) > Date.now()) bad.push(`${f}: date ${rec.at} is in the future`);
    if (!rec || !Number.isInteger(rec.run_id)) bad.push(`${f}: no run_id`);
  }
  assert.deepEqual(bad, [], 'weights with no trustworthy date');
});

test('every unmeasured entry says why it has no figure', () => {
  const silent = Object.entries(unmeasured).filter(([, why]) => typeof why !== 'string' || why.trim().length < 20);
  assert.deepEqual(silent.map(([f]) => f), [], 'unmeasured entries with no reason');
});
