// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A suite that iterates a collection reports how many cases it actually executed, and refuses to
// pass on zero. The count is a fact read off the run, not a guess about the source: a suite whose
// loop was empty says "0 cases" in its own output instead of reporting a green that means nothing.
//
// Use it at the loop, so the count is the loop's own length:
//   const files = cases('fmt_idempotent', readdirSync(exDir).filter(isRuu));
//   for (const name of files) { ... }
// and once per suite, in a hook, so the count reaches the output even when nothing was executed:
//   test.after(() => reportCases('fmt_idempotent'));
//
// floor is the number of cases below which the suite is not doing the work it claims. It defaults
// to 1, which is the honest default for a suite that exists to iterate something. A suite with a
// legitimate reason to run a variable number of cases (a corpus that shrinks) declares its own
// floor and says why in a comment; it does not get to declare 0.
const counts = new Map();

export function cases(suite, collection, { floor = 1 } = {}) {
  const n = Array.isArray(collection) ? collection.length
    : collection && typeof collection.size === 'number' ? collection.size
    : 0;
  const prev = counts.get(suite) || { n: 0, floor };
  counts.set(suite, { n: prev.n + n, floor: Math.max(prev.floor, floor) });
  if (n < floor) {
    throw new Error(`${suite}: this suite executed ${n} case(s) and its floor is ${floor} - a pass ` +
      `over ${n} cases is a pass that measured nothing`);
  }
  return collection;
}

// A suite whose precondition was missing skips its cases rather than failing them, and says so:
// reportCases(suite, { skipped: true }) prints the count with a skip marker and does not throw.
// The distinction the gate needs is between "ran nothing and passed" (the defect) and "ran nothing
// and skipped" (honest, and already governed by the skip gate's allowlist). Without the marker the
// two would look identical in the output, which is how the defect hid in the first place.
export function reportCases(suite, { skipped = false } = {}) {
  const entry = counts.get(suite);
  if (!entry && skipped) {
    console.log(`# cases ${suite} 0 floor 1 skipped`);
    return 0;
  }
  if (skipped && entry && entry.n === 0) {
    console.log(`# cases ${suite} 0 floor ${entry.floor} skipped`);
    return 0;
  }
  if (!entry) {
    throw new Error(`${suite}: no cases were recorded - call cases() at the loop, so the run can ` +
      `say how many it executed`);
  }
  console.log(`# cases ${suite} ${entry.n} floor ${entry.floor}`);
  if (entry.n < entry.floor) {
    throw new Error(`${suite}: ${entry.n} case(s) executed, floor ${entry.floor}`);
  }
  return entry.n;
}

export function recordedCases() {
  return Object.fromEntries([...counts].map(([k, v]) => [k, v.n]));
}

// A suite that exists to check one fixed thing has no collection to count, and inventing one would be
// ceremony. It says so instead of staying silent, and it has to give a reason: the gate prints every
// exemption it uses, so an exempt suite is named in the output rather than becoming a silent hole.
export function nothingToCount(suite, why) {
  if (!why || !why.trim()) {
    throw new Error(`${suite}: nothingToCount needs a reason - an unnamed exemption is a silent hole`);
  }
  console.log(`# cases ${suite} 0 floor 0 nothing-to-count ${why.trim()}`);
}
