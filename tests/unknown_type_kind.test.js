// Two functions answer a question about a type by switching on its kind and falling back to `true`:
// the ownership pass's copy-ness question (`computeCopy`) and the type system's equality. Both
// fallbacks are the wrong side of their question. `true` for copy-ness means "this value can be
// duplicated", and a duplicated owner is a second free; `true` for equality means "these two types
// are the same", and `assignable` then accepts one for the other.
//
// The kinds are a closed set today, so neither fallback is reachable by a Ruu program - which is
// exactly why they are worth a test. The day a kind is added, these two fail and name the kind,
// instead of the compiler quietly answering the wrong question. The control is this same file
// against the parent commit, where both cases return `true` and both assertions fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Ownership } from '../compiler/semantic/ownership.js';
import { equal } from '../compiler/types/types.js';

test('a type kind the copy question does not know throws instead of answering "copy"', () => {
  const p = new Ownership({}, { path: 'fixture.ruu' });
  assert.throws(
    () => p.computeCopy({ k: 'NotARealKind' }, new Set()),
    (e) => {
      assert.match(e.message, /does not know whether a type of kind 'NotARealKind' is a copy/);
      assert.match(e.message, /add a case for it/);
      return true;
    },
  );
});

test('a type kind equality does not know throws instead of answering "equal"', () => {
  assert.throws(
    () => equal({ k: 'NotARealKind' }, { k: 'NotARealKind' }),
    (e) => {
      assert.match(e.message, /no case for kind 'NotARealKind'/);
      assert.match(e.message, /makes different types compare equal/);
      return true;
    },
  );
});

test('the kinds that are handled still answer as before', () => {
  const p = new Ownership({}, { path: 'fixture.ruu' });
  assert.equal(p.computeCopy({ k: 'prim', name: 'int64' }, new Set()), true);
  assert.equal(p.computeCopy({ k: 'dyn', name: 'Error' }, new Set()), false);
  assert.equal(equal({ k: 'unit' }, { k: 'unit' }), true);
  assert.equal(equal({ k: 'never' }, { k: 'never' }), true);
  assert.equal(equal({ k: 'prim', name: 'int64' }, { k: 'prim', name: 'f64' }), false);
  assert.equal(equal({ k: 'prim', name: 'int64' }, { k: 'unit' }), false);
});
