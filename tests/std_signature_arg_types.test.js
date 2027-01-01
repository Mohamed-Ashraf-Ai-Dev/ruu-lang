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

// PEELING MUST NOT BECOME ACCEPTING. A reference argument is dereferenced until it fits the
// parameter, and the two cases below are what stops that rule from becoming "peel until something
// passes": a reference to a STRING does not fit `&Vec<T>` at any depth, and a reference to a
// reference to a Vec does. The refusal has to name the parameter as written and the argument it was
// given, or a reader cannot tell which of the two is wrong.
test('a reference to a string is still refused, at any depth of peeling', () => {
  assert.deepEqual(codes(main('let s = "abc"; let r = &s; var n = collections::len(r); print(to_string(n));')), ['E0200']);
  const diags = checkSource(main('let s = "abc"; let r = &s; var n = collections::len(r); print(to_string(n));')).diagnostics;
  const d = diags.find((x) => x.code === 'E0200');
  assert.match(d.message, /&Vec<T>/, 'the refusal names the parameter as it was written');
  assert.match(d.message, /string/, 'and the argument it was given');
});

test('a reference to a reference to a Vec is peeled and accepted', () => {
  assert.deepEqual(codes(main('var v: Vec<int64> = Vec::new(); v.push(1); let r = &v; print(to_string(collections::len(r)));')), []);
  assert.deepEqual(codes("fn f(v: &mut Vec<int64>) -> uint64 { let r = &v; return collections::len(r); }\nfn main() { var v: Vec<int64> = Vec::new(); v.push(1); print(to_string(f(&mut v))); }"), []);
});
