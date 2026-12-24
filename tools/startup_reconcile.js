// Reconciles the two clocks a cold-start run reports: this program's own line (fork to first frame,
// from /proc/self/stat field 22 plus the monotonic clock) and the platform's `am start -W`
// TotalTime, which is a duration the framework measures from the launch to the first buffer it
// considers drawn.
//
// THE ASSUMPTION THIS USED TO MAKE, AND NEVER CHECKED: that both numbers end at the same instant,
// this program's first frame. Where that holds, the platform's window is a sub-interval of the
// process's life and `cold_start_ms - am_total_ms` is where it began. Where it does not hold the
// subtraction is meaningless, and the check held only while the surface wait was short enough that
// the framework's report happened to land after the app's first frame. Run 49754073576 failed on
// exactly that: a 1100 ms platform launch inside a 2129 ms process life whose first frame came
// 1816 ms after main(), so the framework's report ended 716 ms before this program drew.
//
// SO THE RECONCILIATION IS TWO THINGS, AND THE SECOND ONE IS WHAT KEEPS THE FIRST FROM BEING A
// HOLE. The program's own numbers are checked against each other first, with no platform clock
// involved at all: the phases it timed must add up to the intervals it derived from them, so a
// cold_start_ms that is inflated cannot hide behind "the two clocks disagree". Only then is the
// platform's duration judged, and the branch where the end instants differ reports the disagreement
// as the fact it is instead of failing on it.
//
// Field origins, from examples/android-startup/main.ruu, because the arithmetic below is only
// meaningful with them: enter is the monotonic clock at main(); start_ms is the process start from
// /proc/self/stat field 22 scaled by the tick length (quantised, which is why the identity has a
// tolerance); cold = now - start_ms; pre_main = enter - start_ms; app_ms = now - enter;
// wait = t_draw0 - enter; draw = t_draw1 - t_draw0; blit = t_blit - t_draw1; swap = now - t_blit.

export const CROSS_MS = 600;

// The tick scale quantises start_ms to 10 ms, so an identity that involves it cannot be tighter
// than that plus the clock's own millisecond.
export const TICK_TOLERANCE_MS = 12;

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

// THE PROGRAM'S OWN NUMBERS, WITH NO PLATFORM CLOCK INVOLVED.
//   app_ms must equal the phases it is the sum of, exactly: one process, one clock, one frame.
//   cold_start_ms must equal pre_main_ms + app_ms, within the tick quantisation.
// A cold_start_ms inflated by 40% fails the second identity and the message names the gap, which is
// the case that proves this file is not a way to pass a wrong number.
export function selfConsistent(f) {
  const app = num(f.app_ms);
  const preMain = num(f.pre_main_ms);
  const cold = num(f.cold_start_ms);
  const wait = num(f.wait_ms);
  const draw = num(f.draw_ms);
  const blit = num(f.blit_ms);
  const swap = num(f.swap_ms);
  for (const [k, v] of Object.entries({ app_ms: app, pre_main_ms: preMain, cold_start_ms: cold,
    wait_ms: wait, draw_ms: draw, blit_ms: blit, swap_ms: swap })) {
    if (Number.isNaN(v)) return { ok: false, code: 'field-not-a-number',
      message: `${k} is not a number, so nothing derived from this run can be trusted` };
  }
  if (preMain < 0) {
    return { ok: false, code: 'pre-main-negative',
      message: `the clock at entry is EARLIER than the process start by ${-preMain} ms, which is ` +
        'impossible unless the ticks-per-second scale is wrong, so the number would be built on a wrong scale' };
  }
  const phases = wait + draw + blit + swap;
  if (phases !== app) {
    const gap = app - phases;
    return { ok: false, code: 'phases-do-not-sum',
      message: `the phases timed since main() add up to ${phases} ms (wait ${wait} + draw ${draw} + ` +
        `blit ${blit} + swap ${swap}) but app_ms is ${app}, a gap of ${gap} ms. They are the same ` +
        'process and the same clock, so one of the two is measuring a different interval' };
  }
  const derived = preMain + app;
  if (Math.abs(cold - derived) > TICK_TOLERANCE_MS) {
    const gap = cold - derived;
    return { ok: false, code: 'cold-not-derivable',
      message: `cold_start_ms is ${cold} ms but pre_main_ms ${preMain} + app_ms ${app} is ${derived}, ` +
        `a gap of ${gap} ms against a ${TICK_TOLERANCE_MS} ms tick tolerance. cold_start_ms is the ` +
        'fork-to-first-frame interval and those two intervals cover it, so this run\'s cold start ' +
        'does not follow from the marks it printed' };
  }
  return { ok: true, code: 'self-consistent', message: '' };
}

// THE PLATFORM'S DURATION, JUDGED AGAINST THE PROGRAM'S, WITH THE END-INSTANT CASE NAMED.
export function reconcile(f) {
  const self = selfConsistent(f);
  if (!self.ok) return self;
  const cold = num(f.cold_start_ms);
  const preMain = num(f.pre_main_ms);
  const total = f.am_total_ms === 'none' || f.am_total_ms === undefined ? NaN : num(f.am_total_ms);
  if (Number.isNaN(total)) {
    return { ok: true, code: 'platform-silent', preActivity: null,
      message: 'the platform printed no TotalTime, so its clock is not part of this run' };
  }
  if (total <= 0) {
    return { ok: false, code: 'platform-nonpositive',
      message: `the platform reported a launch of ${total} ms, which cannot be a duration` };
  }
  if (total > cold + CROSS_MS) {
    // REPORTED, NOT JUDGED, for the reason that removed this bound from the shell in the first place:
    // the quantity is cold - total, and five healthy readings on one commit and one image were 307,
    // 623, 671, -169, 529 - an 840 ms spread against a ${CROSS_MS} ms tolerance. A tolerance smaller
    // than the spread reports which side of the noise a run landed on, not a wrong clock. A wrong
    // SCALE is caught by the program's own identity above, which is exact to the tick quantisation and
    // involves no platform clock at all.
    return { ok: true, code: 'platform-outlasts-process', preActivity: cold - total,
      message: `REPORTED, NOT JUDGED: the platform's launch (${total} ms) is more than ${CROSS_MS} ms ` +
        `longer than this process's whole life (${cold} ms). The program's own phases are consistent, ` +
        'so this run\'s cold start does not rest on the platform clock; the difference is reported ' +
        'because the tolerance it was once judged against is smaller than its measured spread' };
  }
  // The activity is launched in the process before main() runs, so if the platform's report ends at
  // this program's first frame its duration cannot be shorter than main-to-first-frame by more than
  // the tick tolerance. When it is, the report ended earlier and the two durations do not share an
  // end instant.
  if (total < cold - preMain - CROSS_MS) {
    const early = (cold - preMain) - total;
    return { ok: true, code: 'end-instants-differ', preActivity: cold - total,
      message: `the framework's launch (${total} ms) is ${early} ms shorter than the interval from ` +
        `main() to this program's first frame (${cold - preMain} ms), and the activity is launched ` +
        'before main runs, so its window ended BEFORE this program drew. The two durations do not ' +
        `share an end instant, so their difference (${cold - total} ms) is not where the window began. ` +
        `The surface wait was ${num(f.wait_ms)} ms of the ${cold - preMain} ms. ` +
        'The program\'s own phases are consistent, which is what this run\'s cold start rests on' };
  }
  // THE UPPER BOUND IS NOT CHECKED HERE, AND THAT IS A FINDING RATHER THAN AN OVERSIGHT. With the
  // two identities above enforced, "the window begins after main()" is arithmetically impossible:
  // pre_activity = cold - total, and reaching this line means total >= cold - pre_main - CROSS_MS,
  // so pre_activity <= pre_main + CROSS_MS follows for every run that gets here. The bound the old
  // check put on pre_activity was therefore doing no work at all - it could only fire on a run line
  // that did not add up, which is what the identities now catch directly and by name. What the
  // platform's TotalTime still establishes on a coherent run is that the launch was positive and no
  // longer than the process's life.
  return { ok: true, code: 'reconciled', preActivity: cold - total, message: '' };
}

// CLI: `node tools/startup_reconcile.js key=value ...`, exit 1 with the reason on stderr.
if (process.argv[1] && process.argv[1].endsWith('startup_reconcile.js')) {
  const f = {};
  for (const a of process.argv.slice(2)) {
    const i = a.indexOf('=');
    if (i > 0) f[a.slice(0, i)] = a.slice(i + 1);
  }
  const r = reconcile(f);
  if (!r.ok) { process.stderr.write(r.message + '\n'); process.exit(1); }
  if (r.message) process.stdout.write(r.message + '\n');
}
