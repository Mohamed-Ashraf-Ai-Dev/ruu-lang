import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcile, selfConsistent, CROSS_MS } from '../tools/startup_reconcile.js';

// Two cold-start runs, as literals, because the whole point of this file is that the check must go
// RED on a wrong number and GREEN on a slow emulator.
//
// RUN 49754073576, job 153272365100, step 12, is the failure that produced this file. The line,
// verbatim:
//   cold_start_ms=2129 am_start_total_ms=1100 am_start_wait_ms=1102 pre_activity_ms=1029
//   pre_main_ms=313 app_ms=1816 wait_ms=1256 draw_ms=37 blit_ms=342 swap_ms=181
// Every identity holds on it: 1816 = 1256+37+342+181, 2129 = 313+1816, 1029 = 2129-1100. The
// platform reported a 1100 ms launch while this program's first frame came 1816 ms after main(), so
// the framework's window ended 716 ms before this program drew and the two durations do not share
// an end instant.
const SLOW_SURFACE = {
  cold_start_ms: 2129, pre_main_ms: 313, app_ms: 1816,
  wait_ms: 1256, draw_ms: 37, blit_ms: 342, swap_ms: 181, am_total_ms: 1100,
};

// The run the check was written against, which the driver's comment quotes: pre_main 516, wait 1444,
// draw 1, cold 1961, platform 1703.
const BASELINE = {
  cold_start_ms: 1961, pre_main_ms: 516, app_ms: 1445,
  wait_ms: 1444, draw_ms: 1, blit_ms: 0, swap_ms: 0, am_total_ms: 1703,
};

test('a slow emulator surface is not a clock error: the end instants differ, and the run is kept', () => {
  const r = reconcile(SLOW_SURFACE);
  assert.equal(r.ok, true, r.message);
  assert.equal(r.code, 'end-instants-differ');
  assert.match(r.message, /ended BEFORE this program drew/);
  assert.match(r.message, /1256/, 'the message names the surface wait that caused it');
  assert.match(r.message, /716 ms shorter/, 'the gap is main-to-frame 1816 minus the platform 1100');
  assert.equal(r.preActivity, 1029, 'the difference the driver printed, from the same two numbers');
});

test('the same run with cold_start_ms inflated 40% is RED, and the gap is named', () => {
  const inflated = { ...SLOW_SURFACE, cold_start_ms: Math.round(SLOW_SURFACE.cold_start_ms * 1.4) };
  const r = reconcile(inflated);
  assert.equal(r.ok, false, 'an inflated cold start must not reach the end-instants branch');
  assert.equal(r.code, 'cold-not-derivable');
  assert.match(r.message, /cold_start_ms is 2981/);
  assert.match(r.message, /313 \+ app_ms 1816 is 2129/, 'the message shows both sides of the identity');
  assert.match(r.message, /gap of 852 ms/);
});

test('the baseline run still reconciles: the platform window sits inside the process life', () => {
  const r = reconcile(BASELINE);
  assert.equal(r.ok, true, r.message);
  assert.equal(r.code, 'reconciled');
  assert.equal(r.preActivity, 1961 - 1703);
});

test('phases that do not add up to app_ms are RED without any platform clock', () => {
  const r = selfConsistent({ ...BASELINE, blit_ms: 100 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'phases-do-not-sum');
  assert.match(r.message, /gap of -100 ms/);
});

test('a platform report that ends before the app drew is reported for any such run, not only slow ones', () => {
  // The same shape as the failing run, at a different scale: cold 2000 with pre_main 7 leaves 1993 ms
  // from main() to the first frame, and an 800 ms platform launch ends 1193 ms before it. This used to
  // be the case the check called "the window begins after main()", and it could only fail because the
  // run line it was fed did not add up; on a coherent line it is the end-instants case like any other.
  const r = reconcile({ cold_start_ms: 2000, pre_main_ms: 7, app_ms: 1993, wait_ms: 1987,
    draw_ms: 2, blit_ms: 1, swap_ms: 3, am_total_ms: 800 });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.code, 'end-instants-differ');
  assert.match(r.message, /1193 ms shorter/);
});

// REPORTED, NOT JUDGED. This case used to be RED, and the bound it exercised is the same one the
// shell removed: the quantity is cold - total, whose five healthy readings on one commit and one image
// were 307, 623, 671, -169, 529 - an 840 ms spread against CROSS_MS=600. A tolerance smaller than the
// spread cannot judge it, so the run is kept and the difference is named. The scale error it was meant
// to catch is caught by the program's own identity, which is the next test down.
test('a platform launch longer than the process life is REPORTED, not failed', () => {
  const r = reconcile({ ...BASELINE, am_total_ms: BASELINE.cold_start_ms + CROSS_MS + 1 });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.code, 'platform-outlasts-process');
  assert.match(r.message, /REPORTED, NOT JUDGED/);
  assert.match(r.message, /2562 ms/, 'the platform launch is named');
  assert.match(r.message, /1961 ms/, 'the process life it is compared against is named');
  assert.equal(r.preActivity, BASELINE.cold_start_ms - (BASELINE.cold_start_ms + CROSS_MS + 1));
});

// AND THE THING THE BOUND WAS FOR IS STILL CAUGHT, by an identity rather than by a tolerance: a clock
// scaled wrong by 1.4 leaves cold_start_ms at 2745 beside pre_main 516 + app 1445 = 1961.
test('a clock scaled wrong is still RED, on the program\'s own identity', () => {
  const r = reconcile({ ...BASELINE, cold_start_ms: 2745 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'cold-not-derivable');
  assert.match(r.message, /gap of 784 ms against a 12 ms tick tolerance/);
});

test('a platform launch of zero is RED rather than read as absent', () => {
  const r = reconcile({ ...BASELINE, am_total_ms: 0 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'platform-nonpositive');
});

test('a negative pre_main is RED: the ticks scale is the witness it always was', () => {
  const r = selfConsistent({ ...BASELINE, pre_main_ms: -5, cold_start_ms: 1961 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'pre-main-negative');
});

test('no TotalTime is a named absence, not a failure and not a zero', () => {
  const r = reconcile({ ...BASELINE, am_total_ms: 'none' });
  assert.equal(r.ok, true);
  assert.equal(r.code, 'platform-silent');
});
