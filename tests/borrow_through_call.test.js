import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const FIRST = 'fn first(v: &Vec<int64>) -> &int64 { return &v[0]; } ';
const HEAD = 'var v: Vec<int64> = Vec::new(); v.push(7); let b = &v; ';
const main = (body) => FIRST + `fn main() { ${body} }`;

// A call's result borrows every block-local its arguments reach THROUGH a reference, not only the
// ones written at the call site as a borrow expression. `let b = &v; first(b)` was accepted, the
// borrow ended at b's last use, and the write below then reallocated the vector while `r` pointed
// into the old buffer: llvm printed 34344108032 where the interpreter and js printed 7, exit 0.
test('a borrow carried into a call through a local reference is refused when the place is written', () => {
  assert.deepEqual(codes(main(HEAD + 'let r = first(b); var i: int64 = 0; while i < 3 { v.push(i); i = i + 1; } print(to_string(*r));')), ['E0705']);
});

// The arm that already worked, kept so a fix for the one above cannot be made by breaking this one.
test('the borrow written at the call site is refused, as before', () => {
  assert.deepEqual(codes(main('var v: Vec<int64> = Vec::new(); v.push(7); let r = first(&v); v.push(1); print(to_string(*r));')), ['E0705']);
});

// The keepalive arm: one more read of the same reference after the mutation refused the program
// even before this fix, because b's own borrow record was still live. It must stay refused.
test('one more read of the local reference keeps it refused', () => {
  assert.deepEqual(codes(main(HEAD + 'let r = first(b); v.push(1); print(to_string(*b)); print(to_string(*r));')), ['E0705']);
});

// The legal shapes beside it: the result is read, the vector is not written, and a borrow that dies
// with its block does not outlive the block.
test('reading the result without writing the vector is legal', () => {
  assert.deepEqual(codes(main(HEAD + 'let r = first(b); print(to_string(*r)); print(to_string(v.len()));')), []);
});

test('a borrow that dies with its block does not block a later write', () => {
  assert.deepEqual(codes(main(HEAD + '{ let r = first(b); print(to_string(*r)); } v.push(8); print(to_string(v.len()));')), []);
});
