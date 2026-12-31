// A std signature with a type variable is instantiated from the arguments. When no argument binds
// the variable the parameter became `&Vec<ERR>` and fits() accepts anything against ERR, so the call
// passed the check, built, and read a Vec header out of a string: `collections::len("a" + to_string(1))`
// printed 12641 on llvm and wasm while the interpreter refused the same program with std::bad_arg.
// binary::len refuses the shape already, because its parameter is `bytes` and has no variable to
// leave unbound. The builtin `len` is a different check (checker.js) and still takes a string.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const main = (b) => `fn main() { ${b} }`;

test('collections::len refuses a string at check time', () => {
  assert.deepEqual(codes(main('var n = collections::len("a" + to_string(1)); print(to_string(n));')), ['E0200']);
});

test('collections::len still takes a Vec, borrowed and by value', () => {
  assert.deepEqual(codes(main('var v: Vec<int64> = Vec::new(); v.push(1); print(to_string(collections::len(&v)));')), []);
  assert.deepEqual(codes(main('var v: Vec<int64> = Vec::new(); v.push(1); print(to_string(collections::len(v)));')), []);
});

test('the builtin len still takes a string', () => {
  assert.deepEqual(codes(main('let s = "abc"; print(to_string(len(s)));')), []);
});

test('binary::len refuses a string, as it did', () => {
  assert.deepEqual(codes(main('print(to_string(binary::len("ab")));')), ['E0200']);
});
