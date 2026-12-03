// The native half of Vec<T>, called directly.
//
// The checker makes indices unsigned, so the negative cases here cannot be
// written in Ruu source; they check what the native functions do with a value
// that reaches them anyway (a hand-built call, a future generic, a bug in the
// checker). A negative index must not read or write a property of the array.
import test from 'node:test';
import assert from 'node:assert/strict';
import { VEC_NATIVE } from '../std/vec.js';
import { Trap } from '../compiler/interpreter/errors.js';

// The interpreter surface VEC_NATIVE uses: deref, record and the current node.
function fakeInterp() {
  const undo = [];
  return {
    undo,
    deref: (v) => v,
    record: (fn) => undo.push(fn),
    callNode: { line: 1, col: 1 },
  };
}

test('vec_get answers none for every index that is not an element', () => {
  const it = fakeInterp();
  const v = { $vec: [10n, 20n] };
  assert.equal(VEC_NATIVE.vec_get(it, [v, 0n]), 10n);
  assert.equal(VEC_NATIVE.vec_get(it, [v, 1n]), 20n);
  assert.equal(VEC_NATIVE.vec_get(it, [v, 2n]), null);
  assert.equal(VEC_NATIVE.vec_get(it, [v, -1n]), null, 'a negative index is a miss, not a[-1]');
  assert.equal(VEC_NATIVE.vec_get(it, [{ $vec: [] }, -1n]), null);
});

test('vec_set traps on a negative index instead of writing a property', () => {
  const it = fakeInterp();
  const v = { $vec: [10n, 20n] };
  assert.throws(() => VEC_NATIVE.vec_set(it, [v, -1n, 99n]), (e) => e instanceof Trap && e.kind === 'bounds');
  assert.deepEqual(Object.keys(v.$vec), ['0', '1']);
  assert.deepEqual(v.$vec, [10n, 20n]);
  VEC_NATIVE.vec_set(it, [v, 1n, 30n]);
  assert.deepEqual(v.$vec, [10n, 30n]);
  it.undo.forEach((fn) => fn());
  assert.deepEqual(v.$vec, [10n, 20n], 'the recorded undo step restores the old element');
});

test('vec_push, vec_pop and vec_clear record undo steps that roll back', () => {
  const it = fakeInterp();
  const v = { $vec: [1n] };
  VEC_NATIVE.vec_push(it, [v, 2n]);
  VEC_NATIVE.vec_pop(it, [v]);
  VEC_NATIVE.vec_push(it, [v, 3n]);
  VEC_NATIVE.vec_clear(it, [v]);
  assert.deepEqual(v.$vec, []);
  it.undo.reverse().forEach((fn) => fn());
  assert.deepEqual(v.$vec, [1n], 'every step unwinds in reverse order');
});

test('vec_pop on an empty vector is none and records nothing', () => {
  const it = fakeInterp();
  const v = { $vec: [] };
  assert.equal(VEC_NATIVE.vec_pop(it, [v]), null);
  assert.equal(it.undo.length, 0);
});
