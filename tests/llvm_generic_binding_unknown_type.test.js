// bindGenerics matches a type in syntax form against the type the checker resolved, recording what
// each type parameter stands for. It had no case for a syntax type it did not know: the switch fell
// through, nothing was bound, and the emitted code then used a concrete type nobody wrote.
//
// The kinds are a closed set in the parser: NamedType, RefType, ArrayType, TupleType,
// OptionalType, FnType and DynType. Six of them can carry a generic. DynType cannot - a `dyn Trait`
// names a trait, not a type parameter - so it is answered explicitly, and anything else stops.
//
// The control is this file against the parent commit, where the unknown-kind case returns silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Generator } from '../compiler/backend/llvm.js';

// A dispatcher test needs the method, not a whole backend: the default path touches nothing on
// `this` before it throws, and the DynType path returns before it touches anything at all.
const gen = () => Object.create(Generator.prototype);

test('a syntax type kind generic binding does not know stops, naming the kind', () => {
  assert.throws(
    () => gen().bindGenerics(new Map(), { type: 'NotAType', line: 5, col: 2 }, { k: 'prim', name: 'int64' }),
    (e) => {
      assert.match(e.message, /no case for a 'NotAType' type/);
      assert.match(e.message, /bound to nothing/);
      return true;
    },
  );
});

test('a dyn type binds nothing and does not stop', () => {
  const subst = new Map();
  assert.doesNotThrow(() => gen().bindGenerics(subst, { type: 'DynType', name: 'Error' }, { k: 'dyn', name: 'Error' }));
  assert.equal(subst.size, 0);
});

test('a named type still binds its parameter', () => {
  const g = gen();
  g.isConcreteTypeName = () => false;
  const subst = new Map();
  g.bindGenerics(subst, { type: 'NamedType', name: 'T' }, { k: 'prim', name: 'int64' });
  assert.deepEqual([...subst.entries()], [['T', { k: 'prim', name: 'int64' }]]);
});
