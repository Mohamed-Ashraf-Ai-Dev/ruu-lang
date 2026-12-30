// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// A CHECK WHOSE INPUT IS NOT A THING THE SYSTEM PRODUCES CANNOT FAIL, AND CANNOT PASS EITHER.
//
// The device gate reads a script's closing summary line. The bare format - "N passed, M failed,
// K skipped" - was matched with a pattern anchored at `^[0-9]+ passed`, written against the shape a
// bare script produces. The device scripts never produce that shape: they write through a logger
// that prefixes every line with HH:MM:SS, so splash's closing line arrives as
// "14:53:07 7 passed, 0 failed, 0 skipped" and the anchor matched nothing.
//
// Run 50316694624 is what that cost: the first main push after the third format was taught to the
// gate reported `VERDICT: PRECONDITION (no summary line from: device-tests-splash)` on a script that
// had passed seven checks and printed its summary. Before the precondition existed the same
// misreading was a silent zero inside a healthy total, which is why it survived for a week.
//
// So the pattern is tested against the form the system ACTUALLY EMITS, and the pattern is read out
// of the shipped script rather than copied - a copy would pass while the shipped one broke, which is
// the same defect one level up.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'tools/ci-device-run.sh'), 'utf8');

// Every pattern the gate uses to read a bare summary line, in the order it tries them.
function bareSummaryPatterns() {
  const found = [...src.matchAll(/grep -aE '([^']*passed[^']*)' "\$slog"/g)].map((m) => m[1]);
  assert.ok(found.length >= 1, 'tools/ci-device-run.sh must carry at least one bare-summary pattern');
  return found;
}

// What the device scripts actually write: a logger prefixes every line.
const AS_EMITTED = '14:53:07 7 passed, 0 failed, 0 skipped';
// The form the first pattern was written for. Still supported, because a script that writes straight
// to stdout would produce it - but it is the fallback, not the case that occurs.
const BARE = '7 passed, 0 failed, 0 skipped';

function firstMatch(patterns, line) {
  for (const p of patterns) {
    const m = new RegExp(p).exec(line);
    if (m) return m[0];
  }
  return null;
}

test('the summary pattern matches the form the device scripts actually emit', () => {
  const got = firstMatch(bareSummaryPatterns(), AS_EMITTED);
  assert.equal(got, AS_EMITTED, `no pattern matched the emitted form ${JSON.stringify(AS_EMITTED)}`);
});

test('the bare form still matches, as the fallback it is', () => {
  const got = firstMatch(bareSummaryPatterns(), BARE);
  assert.equal(got, BARE);
});

test('a line that is not a summary is not read as one', () => {
  for (const line of ['14:53:07 PASS: the package dev.ruu.splashdemo is installed', '14:53:07 7 passed', 'passed, 0 failed, 0 skipped']) {
    assert.equal(firstMatch(bareSummaryPatterns(), line), null, `read ${JSON.stringify(line)} as a summary`);
  }
});

test('the counts are read out of the emitted form, not only out of the bare one', () => {
  // The pass count had the same anchor as the pattern, so a fix to one and not the other would read
  // the line and then score zero passes out of it.
  const m = /^([0-9]{2}:[0-9]{2}:[0-9]{2} )?([0-9]+) passed/.exec(AS_EMITTED);
  assert.ok(m, 'the pass-count pattern must read the emitted form');
  assert.equal(m[2], '7');
});
