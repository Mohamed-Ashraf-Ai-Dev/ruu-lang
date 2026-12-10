// Backend divergences the differential harness already knows about.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// Why this file exists: the generator now emits trait objects, including one made from a primitive
// impl, and on this tree js accepts that program at build and traps [internal] at run while llvm
// and wasm refuse it at build. Without a registry, every seed that draws the unit turns the lane
// red for a defect that is already tracked, and a lane that is red for a known reason is a lane
// nobody reads. With a registry that only ever excuses, the defect could be fixed and the excuse
// would stay for ever. So the registry is two-directional, which is what makes it a gate:
//
//   - a finding that matches an entry is reported as KNOWN and does not fail the run;
//   - an entry whose units appeared in the run but which did NOT fire is reported as
//     STALE-KNOWN and fails it, so the fix lands with the entry deleted, not with the entry
//     quietly outliving its bug.
//
// An entry names the units that can produce it, so a run that never exercised those units cannot
// report a stale entry. An excuse that could fire on an unrelated program would be worse than no
// excuse at all, which is why the match is on the target, the units and the trap text together.

// `targets` is the DECLARED-BACKENDS field: the backends an entry's divergence must be checked on.
// An entry whose divergence is js-only declares ['js']; one that is a cross-backend difference
// declares every backend it spans. A checker may only call an entry STALE when it actually ran every
// backend the entry declares, and it must report an entry it could not exercise as NOT-EXERCISED, by
// name, never as passed and never as stale. A stale verdict from a run that never built the backend
// is an instruction to delete a live bug, which is what happened to js-primitive-trait-object.
export const KNOWN = [
  {
    id: 'js-primitive-trait-object',
    targets: ['js'],
    // Every unit that builds a trait object from a primitive belongs in this list. Forgetting one
    // gives a red, never a false pass, so the list can only fail safe.
    units: ['traitprim', 'dynvecelem'],
    test: (detail) => /no implementation of '/.test(detail ?? ''),
    // The live witness, re-measured 2026-12-10: the traitprim unit at seed 900 built for js and run
    // traps `tp.ruu:4:50: runtime error [internal] no implementation of 'show' for this value`, and
    // dynvecelem traps the same way at 10:16. It reproduces at v1.0.0 (4d199437) and on the fuzz
    // branch, so this entry is live and must not be deleted on a stale report from a run that did not
    // build js.
    what: 'js accepts a trait object made from a primitive impl at build and traps [internal] in dynCall at run, because tagOf gives a primitive no tag; llvm and wasm refuse the same program at build with E-BACKEND. Fix is PR #80; note that c098f7b5 is a merge of main into fix/js-prim-trait-object and touches CI and device files, not the js backend, so it is not the fixing commit - name the real sha when the PR lands. Delete this entry when it merges.',
    since: '2026-12-09',
  },
  {
    id: 'llvm-wasm-enum-trait-object',
    targets: ['llvm', 'wasm'],
    units: ['traitenum'],
    test: (detail) => /no struct named '/.test(detail ?? ''),
    // Two defects wear this one diagnostic and they are held by two separate work items. The compile failure
    // is the enum-backed trait object build failure on llvm and wasm. The missing
    // line and column is a separate defect: every backend refusal should name its position,
    // for which this message is the sharpest counterexample: it says "no struct named 'Sh0'" when Sh0
    // is an enum, so the backend is describing the wrong object. This entry matches the compile
    // failure only. If the fix makes the refusal positioned instead of compiling the program, the
    // match text changes and the stale check says so.
    what: 'llvm and wasm cannot compile a trait object whose impl is on an enum. The diagnostic is an E-BACKEND with no line and column ("llvm cannot compile this node: no struct named \'Sh0\' is known to the llvm backend", and wasm says "cannot compile null" before the same sentence), where every other backend refusal names a position. The interpreter and js run the same program and print the same three lines. Delete the entry when the backends compile it.',
    since: '2026-12-09',
  },
];

// The entry that excuses this finding, or null. A finding is only excused when its target, the
// units this program drew and the trap text all agree with the entry.
export function knownFor(finding, unitNames) {
  const names = (unitNames ?? []).map((u) => String(u).split('#')[0]);
  for (const k of KNOWN) {
    const targets = k.targets ?? (k.target ? [k.target] : []);
    if (targets.length && !targets.includes(finding.target)) continue;
    if (!k.units.some((u) => names.includes(u))) continue;
    if (!k.test(finding.detail)) continue;
    return k;
  }
  return null;
}

// The same lookup for a hand-written program, which has no unit names to attribute it with, so the
// match rests on the target and the trap text alone. Only --program uses this: a generated seed and
// every unit check always go through knownFor, where the units must agree as well.
export function knownByText(finding) {
  for (const k of KNOWN) {
    const targets = k.targets ?? (k.target ? [k.target] : []);
    if (targets.length && !targets.includes(finding.target)) continue;
    if (!k.test(finding.detail)) continue;
    return k;
  }
  return null;
}

// Entries that should have fired for these units and did not: the defect is gone, so the excuse
// has to go with it. `fired` is the set of entry ids that matched at least once in this run.
//
// `backends` says which targets the run could actually observe. A check that only builds js cannot
// witness an llvm divergence, so it must not call that entry stale: a stale report that the run had
// no way to disprove is a false red, and false reds are how a gate stops being believed.
export function staleKnown(unitNames, fired, backends = null) {
  const names = (unitNames ?? []).map((u) => String(u).split('#')[0]);
  return KNOWN.filter((k) => {
    if (fired.has(k.id)) return false;
    if (!k.units.some((u) => names.includes(u))) return false;
    if (backends) {
      const targets = k.targets ?? (k.target ? [k.target] : []);
      if (!targets.some((t) => backends.includes(t))) return false;
    }
    return true;
  });
}
