// A reference cannot outlive the value it borrows. E0703 says that for `return`; E0707 says it for
// the other way out, a block: a reference to a value the block declared, stored in a binding that
// outlives the block, names a dead value from the moment the block ends.
//
// What the compiled backends do today is not a crash: a borrowed local is excluded from the
// scope-end free (onlyVecSafe's mention accounting and the borrowedLocals skip in llvm.js), so the
// value stays alive and leaks instead. That is an accident of one analysis, not a promise, and the
// interpreter and the js backend never had a reason to complain at all, which is why the checker
// has to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

const diags = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error');
const codes = (src) => diags(src).map((d) => d.code);
const main = (body) => `fn main() { ${body} }`;
const ok = (src) => assert.deepEqual(codes(src), []);
const A = 'var a: Vec<int32> = Vec::from([1]); ';
const OUT = A + 'var out = &a; ';

test('a reference stored in an outer variable cannot be read after the block that owned the value', () => {
  const src = main(OUT + '{ let b = Vec::from([2, 3]); out = &b; } print(to_string(out.len()));');
  assert.deepEqual(codes(src), ['E0707']);
  const d = diags(src)[0];
  assert.match(d.message, /'out' borrows 'b', which died at the end of its block/);
  assert.match(d.message, /declare 'b' outside it/, 'the message says what to write instead');
  assert.equal(d.line, 1);
});

test('the same reference is fine while the block is still open, or when it is rebound first', () => {
  ok(main(OUT + '{ let b = Vec::from([2, 3]); out = &b; print(to_string(out.len())); }'));
  ok(main(OUT + '{ let b = Vec::from([2, 3]); out = &b; } out = &a; print(to_string(out.len()));'));
  ok(main(OUT + '{ let b = Vec::from([2, 3]); print(to_string(b.len())); } print(to_string(out.len()));'));
});

test('a block whose own value is the reference is the same hole', () => {
  const src = main('let r = { let b = Vec::from([2, 3]); &b }; print(to_string(r.len()));');
  assert.deepEqual(codes(src), ['E0707']);
  assert.match(diags(src)[0].message, /'r' borrows 'b'/);
});

test('passing a dangling reference to a function is a read of it', () => {
  const src = 'fn use_it(r: &Vec<int32>) -> uint64 { return r.len(); } ' +
    main(OUT + '{ let b = Vec::from([2, 3]); out = &b; } print(to_string(use_it(out)));');
  assert.deepEqual(codes(src), ['E0707']);
  // A live reference passed to a call is not refused: nothing a callee can do extends a borrow's
  // life except return it (E0703) or store it through a reference (the next test).
  ok('fn use_it(r: &Vec<int32>) -> uint64 { return r.len(); } ' + main(A + 'print(to_string(use_it(&a)));'));
});

test('a reference stored through another reference outlives the call that stored it', () => {
  const src = 'struct Holder { r: &Vec<int32> }\n' +
    'fn stash(h: &mut Holder, r: &Vec<int32>) { h.r = r; }\n' +
    main(A + 'var h = Holder { r: &a }; { let b = Vec::from([2, 3]); stash(&mut h, &b); } print(to_string(h.r.len()));');
  assert.deepEqual(codes(src), ['E0707']);
  assert.match(diags(src)[0].message, /cannot store a reference in 'h\.r'/);
});

test('a loop and a branch carry the dangling reference out of the block too', () => {
  assert.deepEqual(codes(main(OUT + 'var i = 0; while i < 2 { let b = Vec::from([2, 3]); out = &b; i = i + 1; } print(to_string(out.len()));')), ['E0707']);
  assert.deepEqual(codes(main(OUT + 'if true { let b = Vec::from([2, 3]); out = &b; } print(to_string(out.len()));')), ['E0707']);
});

test('a reference to a value declared outside the block is unaffected', () => {
  ok(main(A + 'var out = &a; { let b = Vec::from([2, 3]); print(to_string(b.len())); out = &a; } print(to_string(out.len()));'));
  ok(main(A + 'let r = &a; { let b = Vec::from([2, 3]); print(to_string(b.len())); } print(to_string(r.len()));'));
  ok('fn f(r: &Vec<int32>) -> uint64 { var out = r; return out.len(); } ' + main(A + 'print(to_string(f(&a)));'));
});

test('a reference that arrives as a call result borrows the argument it was given', () => {
  // The pass does not follow origins through a call, so `pick(&a, &b)` returns an untracked
  // reference. The argument is in front of it, though, so the borrow is visible even when the
  // result is not: storing it in an outer binding that outlives the block is the same E0707.
  const pick = 'fn pick(a: &Vec<int64>, b: &Vec<int64>) -> &Vec<int64> { return b; }\n';
  const body = 'let a: Vec<int64> = Vec::from([1]); var out = &a; ' +
    '{ let b: Vec<int64> = Vec::from([2, 3]); out = pick(&a, &b); } print(to_string(out.len()));';
  assert.deepEqual(codes(pick + main(body)), ['E0707']);
  // Read inside the block, or a call whose arguments borrow only live values, stays clean.
  ok(pick + main('let a: Vec<int64> = Vec::from([1]); var out = &a; ' +
    '{ let b: Vec<int64> = Vec::from([2, 3]); out = pick(&a, &b); print(to_string(out.len())); }'));
  ok(pick + main('let a: Vec<int64> = Vec::from([1]); let b: Vec<int64> = Vec::from([2, 3]); ' +
    'var out = &a; out = pick(&a, &b); print(to_string(out.len()));'));
});

test('a closure that captured a block local cannot be called after the block', () => {
  // A capture is a borrow that lives as long as the closure does, not as long as the statement
  // that made the closure: the closure is handed out of the block with `b` still inside it.
  const VV = 'var a: Vec<Vec<int32>> = Vec::new(); var f: fn() -> uint64 = || a.len(); ';
  const src = main(VV + '{ let b: Vec<Vec<int32>> = Vec::new(); f = || b.len(); } print(to_string(f()));');
  assert.deepEqual(codes(src), ['E0707']);
  const d = diags(src)[0];
  assert.match(d.message, /'f' captures 'b', which died at the end of its block/);
  assert.match(d.message, /declare 'b' outside it/);
  // Called inside the block, or a closure that captures only what outlives the block, is fine.
  ok(main(VV + '{ let b: Vec<Vec<int32>> = Vec::new(); f = || b.len(); print(to_string(f())); }'));
  ok(main(VV + '{ let b: Vec<Vec<int32>> = Vec::new(); let g: fn() -> uint64 = || b.len(); print(to_string(g())); }'));
});
