// THE GUARD HAS TO BE ABLE TO FIRE, or it is a comment. fieldElementsBuiltHere grants a free of every
// element's fields on the strength of finding no push in the block - silence - and the only thing
// making that sound today is that the element type is one the emitter can free in one step. That
// dependency used to live only in the caller; elemFieldsWalkable asks it inside the walk.
//
// These cases are synthetic on purpose: the production filter admits only the flat shape, so a test
// that reached the guard through a real program could only ever show it granting. Asking the
// predicate directly is the one way to show it REFUSES without widening the filter that the guard
// exists to protect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { llvmInternals } from '../compiler/backend/llvm.js';

const walkable = llvmInternals.elemFieldsWalkable;
// elemFieldsWalkable asks a generator only for structInfo, through ownedFieldsOfType. The stub
// answers with the same shape: a list of fields, each carrying its type.
const stub = (types) => ({ structInfo: (n) => { if (!(n in types)) throw new Error('no type ' + n); return { fields: types[n] }; } });
const prim = (name) => ({ k: 'prim', name });
const named = (name) => ({ k: 'named', kind: 'struct', name });

test('the guard refuses an element type whose field owns fields of its own', () => {
  // Elem.inner is a struct that itself owns a Vec, so the one-level const list cannot describe it.
  const g = stub({ Elem: [{ ty: named('Inner') }], Inner: [{ ty: { k: 'named', name: 'Vec' } }] });
  assert.equal(walkable(g, 'Elem'), false);
});

test('the guard refuses an element type that is not a walkable struct at all', () => {
  // A Vec element: ownedFieldsOfType answers null for a type with no field list of its own.
  const g = stub({});
  assert.equal(walkable(g, 'Vec<int64>'), false);
  assert.equal(walkable(g, 'string'), false);
});

test('the guard refuses a type that owns nothing at all', () => {
  const g = stub({ Scalar: [{ ty: prim('int64') }] });
  assert.equal(walkable(g, 'Scalar'), false);
});

test('the guard refuses an element type that owns a string beside a struct field', () => {
  // THE CASE THIS ROW CAME FROM. ownedFieldsOfType reports the string as owning nothing (a prim is
  // skipped), so a guard built on it would admit this type while the element free leaves the string
  // behind. The raw field list names the string, and the guard refuses on it.
  const g = stub({ E: [{ ty: prim('string') }, { ty: named('Inner') }], Inner: [{ ty: prim('int64') }] });
  assert.equal(walkable(g, 'E'), false);
});

test('the guard still admits the flat shape the filter does admit', () => {
  // Elem { inner: Inner } where Inner owns nothing: one block per element, one level, walkable.
  const g = stub({ Elem: [{ ty: named('Inner') }], Inner: [{ ty: prim('int64') }] });
  assert.equal(walkable(g, 'Elem'), true);
});
