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

export function reportCases(suite) {
  const entry = counts.get(suite);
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
