// STAGE 1 of the parameter-ownership work: the analysis alone, used by nothing yet.
//
// The safety property under test is one-directional. The analysis may fail to prove escape and still be
// correct - the result is a leak, which is the behaviour we already have. It may never fail to prove
// borrow, because a borrow licenses freeing the caller's block and marking the argument unshared. So
// every shape that is not proved into a borrow class must come back escapes, and a callee the analysis
// cannot see must come back unknown rather than being left out.
//
// THE CONTROL IS THE UNSOUND-BORROW DIRECTION, because that is the only direction that can hurt. Each
// assertion below names a callee whose body puts the parameter somewhere it can outlive the call, and
// fails if the analysis calls it a borrow. A weakened analysis that started guessing "probably reads"
// turns these red; a strengthened one that proves more borrows has to keep them green while the
// borrow rows stay borrows.
// THE CONTROLS, RUN AND RECORDED HERE BECAUSE A TEST THAT CANNOT FAIL PROVES NOTHING.
//   1. escapeInfo's final return patched to escapes: false - the analysis that claims borrow for every
//      callee. Tests 2 and 5 go red (pass 3, fail 2): every escape shape is claimed as a borrow.
//   2. The call-site class for an invisible callee patched from UNKNOWN to BORROW_READ. Test 3 goes red
//      (pass 4, fail 1): the safety property "unknown is escapes" is gone and the file says so.
// A THIRD MUTATION THAT PROVED NOTHING, kept here because it is the trap. The branch it was meant to
// weaken is the one inside escapeInfo that handles an ExprStmt Call:
//     if (cls === ESCAPE || cls === UNKNOWN) { escapes = true; ... }
// That branch decides the class of a NESTED callee - a call made inside the callee's own body. The
// call site these tests assert about is classified by classOf, which runs escapeInfo and reads its
// return flags; it never passes through that branch. So the mutation was not a control, it was a no-op
// with a comment on it, and all five tests stayed green. A mutation only counts when the run that
// follows it goes red; running it is how that was found out.

// STAGE 1.5'S CONTROLS, run the same way:
//   A. the call-site class patched to BORROW_READ for every resolved callee - a resolution that stopped
//      being an analysis. Tests 1, 2, 7 and 9 go red (pass 5, fail 4).
//   B. the residue dropped instead of counted: a call whose module is not in the tree skipped at the
//      call site. Tests 5, 6 and 8 go red (pass 6, fail 3). A residue that is not counted is a call
//      site the analysis claims does not exist.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from '../compiler/parser/parser.js';
import { classifyFile, classifyProgram, BORROW_READ, BORROW_STORE, ESCAPE, UNKNOWN } from '../compiler/analysis/param_escape.js';

const classify = (src) => {
  const r = classifyFile(parse(src));
  const byCallee = new Map();
  for (const c of r.calls) byCallee.set(c.callee, c.cls);
  return { r, byCallee };
};

const SRC = `
struct Holder { s: string }
fn reads(s: string) -> int64 { return len(s) as int64; }
fn stores_inside(s: string) -> int64 { let v: Vec<string> = Vec::new(); v.push(s); return v.len() as int64; }
fn returns_it(s: string) -> string { return s; }
fn wraps(s: string) -> Holder { return Holder { s: s }; }
fn captures_and_returns(s: string) -> fn() -> int64 { let f = move || { return len(s) as int64; }; return f; }
fn captures_and_calls(s: string) -> int64 { let f = move || { return len(s) as int64; }; return f(); }
fn main() -> Result<()> {
  let a = to_string(1) + "-x";
  let n = reads(a);
  let m = stores_inside(a);
  let t = returns_it(a);
  let h = wraps(a);
  let g = captures_and_returns(a);
  let k = captures_and_calls(a);
  print("{n} {m} {t} {h.s} {k}");
  return core::ok(());
}
`;

test('the borrow classes are claimed only where the pointer cannot leave', () => {
  const { byCallee } = classify(SRC);
  assert.equal(byCallee.get('reads'), BORROW_READ, 'a callee that only reads is a borrow');
  assert.equal(byCallee.get('stores_inside'), BORROW_STORE, 'a store into a local container is a borrow');
  assert.equal(byCallee.get('captures_and_calls'), BORROW_READ, 'a closure called inside the callee is a borrow');
});

test('every shape that can carry the pointer out is escapes', () => {
  const { byCallee } = classify(SRC);
  assert.equal(byCallee.get('returns_it'), ESCAPE, 'returning the parameter is an escape');
  assert.equal(byCallee.get('wraps'), ESCAPE, 'returning a struct that holds it is an escape');
  assert.equal(byCallee.get('captures_and_returns'), ESCAPE, 'a closure that leaves is an escape');
});

test('a callee the analysis cannot see is unknown, never borrow', () => {
  const src = `
fn reads(s: string) -> int64 { return len(s) as int64; }
fn main() -> Result<()> {
  let a = to_string(1) + "-x";
  let f = reads;
  let n = f(a);
  let m = read_and_maybe_keep(a);
  print("{n} {m}");
  return core::ok(());
}
`;
  const { r, byCallee } = classify(src);
  // a function value is not a Path callee: unknown
  assert.equal(byCallee.get('f'), UNKNOWN, 'a call through a function value is unknown');
  // a name with no declaration in this file is unknown too, not dropped and not borrow
  assert.equal(byCallee.get('read_and_maybe_keep'), UNKNOWN, 'an unresolved name is unknown');
  assert.ok(r.calls.length >= 3, 'no call site is dropped from the classification');
});

test('the classification is total: every call site has exactly one class', () => {
  const { r } = classify(SRC);
  const sum = Object.values(r.totals).reduce((a, b) => a + b, 0);
  assert.equal(sum, r.calls.length, 'the totals account for every call site');
  for (const c of r.calls) {
    assert.ok([BORROW_READ, BORROW_STORE, ESCAPE, UNKNOWN].includes(c.cls), `${c.callee} has a class`);
  }
});

test('a generic instantiated with a string is unknown, not dropped', () => {
  // Stage 1 does not instantiate, so the call site cannot be proved a borrow. It must still be COUNTED:
  // a call site that vanishes from the table is the analysis claiming there was nothing to see, which
  // is the one claim it is not allowed to make without proof.
  const src = `
struct Box<T> { v: T }
fn wrap<T>(x: T) -> Box<T> { return Box { v: x }; }
fn keep<T>(x: T) -> int64 { let b = Box { v: x }; return len(b.v) as int64; }
fn main() -> Result<()> {
  let s = to_string(1) + "-x";
  let b = wrap(s);
  let n = keep(s);
  print("{n}");
  return core::ok(());
}
`;
  const { r, byCallee } = classify(src);
  assert.equal(byCallee.get('wrap'), UNKNOWN, 'a generic instantiated with a string is unknown');
  assert.equal(byCallee.get('keep'), UNKNOWN, 'a generic that stores into a field of type T is unknown');
  assert.equal(r.calls.length, 6, 'both generic call sites are counted, not dropped');
});

// STAGE 1.5: a module-qualified call resolves into the module when that module is part of the program.
const LIB = `
pub fn reads(s: string) -> int64 { return len(s) as int64; }
pub fn wrap(s: string) -> Box { return Box { s: s }; }
`;
const APP = `
struct Box { s: string }
fn main() -> Result<()> {
  let a = to_string(1) + "-x";
  let n = lib::reads(a);
  let b = lib::wrap(a);
  let c = string::pad_left(a, 3, " ");
  let d = nowhere::reads(a);
  print("{n} {c}");
  return core::ok(());
}
`;

test('resolution changes the answer where the callee is in the program', () => {
  const alone = classifyFile(parse(APP), 'app');
  const aloneReads = alone.calls.find((c) => c.callee === 'lib::reads');
  assert.equal(aloneReads.cls, UNKNOWN, 'on its own, a module-qualified call is unknown');
  assert.equal(aloneReads.reason, 'module-not-in-tree', 'and it says why');
  const prog = classifyProgram([{ name: 'app', ast: parse(APP) }, { name: 'lib', ast: parse(LIB) }]);
  const reads = prog.calls.find((c) => c.callee === 'lib::reads');
  assert.equal(reads.cls, BORROW_READ, 'resolved, it is a borrow: the module was the whole problem');
});

test('resolution never turns an escaping callee into a borrow', () => {
  // THE CONTROL FOR THE RESOLUTION ITSELF. A resolution that classified everything borrow would be a
  // resolution that stopped being an analysis; this row is what goes red if it ever does.
  const prog = classifyProgram([{ name: 'app', ast: parse(APP) }, { name: 'lib', ast: parse(LIB) }]);
  const wrap = prog.calls.find((c) => c.callee === 'lib::wrap');
  assert.equal(wrap.cls, ESCAPE, 'lib::wrap returns a struct holding the pointer: escapes, resolved or not');
});

test('a module that is not in the tree stays unknown, counted under its own reason', () => {
  const prog = classifyProgram([{ name: 'app', ast: parse(APP) }, { name: 'lib', ast: parse(LIB) }]);
  const pad = prog.calls.find((c) => c.callee === 'string::pad_left');
  assert.equal(pad.cls, UNKNOWN, 'a builtin module is not resolved, so it stays unknown');
  assert.equal(pad.reason, 'module-not-in-tree', 'and it is counted as a residue, not folded into the mass');
  const nowhere = prog.calls.find((c) => c.callee === 'nowhere::reads');
  assert.equal(nowhere.cls, UNKNOWN, 'an imported package that is not here is unknown too');
  assert.equal(nowhere.reason, 'module-not-in-tree', 'with the same reason');
  assert.ok(prog.reasons.get('module-not-in-tree') >= 2, 'the residue is counted separately');
});

test('the ownership fixture classifies the way its measured table says', () => {
  const src = readFileSync(new URL('../examples/leak/ownership.ruu', import.meta.url), 'utf8');
  const { r } = classify(src);
  const calleeClasses = new Set(r.calls.map((c) => `${c.callee}:${c.cls}`));
  // The four positions that read through the caller's block after the call (the copy list) must never
  // be claimed as borrows: those are exactly the ones a wrong free corrupts.
  assert.ok(calleeClasses.has('make:escapes'), 'make returns the struct: escapes');
  assert.ok(calleeClasses.has('escape_closure:escapes'), 'escape_closure returns the closure: escapes');
  assert.ok(calleeClasses.has('read_only:borrow-read'), 'read_only only reads');
  assert.ok(calleeClasses.has('capture:borrow-read'), 'capture calls its closure inside');
  assert.ok(calleeClasses.has('store_field:borrow-store'), 'store_field stores into a struct that dies inside');
  assert.ok(calleeClasses.has('store_push:borrow-store'), 'store_push stores into a vec that dies inside');
  assert.ok(r.totals.unknown <= 2, `only the two method calls on containers are unknown (got ${r.totals.unknown})`);
});
