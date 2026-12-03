import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

// A branch that ends in `return` never reaches the code after it, so a move inside that branch
// must not count as a move afterwards (found by dogfooding: `if !exists { return ok(s); }` then
// using s). A branch that falls through must still count.
const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const S = 'struct S { v: Vec<string> } ';

test('move in a returning branch does not poison the code after it', () => {
  assert.deepEqual(codes(S + 'fn g(flag: bool) -> S { var s = S { v: Vec::new() }; if flag { return s; } s.v.push("x"); return s; } fn main() { print(to_string(g(false).v.len())); }'), []);
  assert.deepEqual(codes(S + 'fn h(flag: bool) -> Result<S> { var s = S { v: Vec::new() }; if flag { return core::ok(s); } return core::ok(s); } fn main() { }'), []);
});
test('else-if chains and match arms that return', () => {
  assert.deepEqual(codes(S + 'fn g(n: int32) -> S { var s = S { v: Vec::new() }; if n == 1 { return s; } else if n == 2 { return s; } match n { 3 => { return s; } _ => {} } return s; } fn main() { }'), []);
});
test('a branch that falls through still moves', () => {
  assert.deepEqual(codes(S + 'fn g(flag: bool) -> S { var s = S { v: Vec::new() }; if flag { let t = s; } return s; } fn main() { }'), ['E0701']);
  assert.deepEqual(codes(S + 'fn g(flag: bool) -> S { var s = S { v: Vec::new() }; if flag { let t = s; return t; } let u = s; return s; } fn main() { }'), ['E0701']);
});
test('a move before the return in the same path is still caught', () => {
  assert.deepEqual(codes(S + 'fn g() -> S { var s = S { v: Vec::new() }; let t = s; return s; } fn main() { }'), ['E0701']);
});
