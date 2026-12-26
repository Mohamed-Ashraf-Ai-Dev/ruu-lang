// A native the compiler is told about and the runtime never got.
//
// This is the exact state reflect::fields::<T>() was in for a while: declared in the
// signature table, so the checker resolves the call and says nothing, and no entry in any
// std/ module, so the interpreter has nothing to run. Before the guard, that call fell
// through to `undefined(args)` and died with "Cannot read properties of undefined (reading
// 'get')" - the compiler reporting a property of its own internals instead of naming the
// thing the program called.
//
// The declaration goes into the same table std/signatures.js feeds (stdlib's STD, which the
// checker reads), so the checker's acceptance is the real one and not a bypass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STD } from '../compiler/semantic/stdlib.js';
import { runSource, Trap } from '../compiler/interpreter/interpreter.js';
import { UNIT } from '../compiler/types/types.js';

const NAME = 'probe::unregistered';
STD[NAME] = { params: [], ret: UNIT };

test('a declared native with no runtime entry refuses by name, and does not crash', () => {
  let err = null;
  try {
    runSource(`fn main() { ${NAME}(); }`, { out: () => {} });
  } catch (e) {
    err = e;
  }
  assert.ok(err, 'the call should not succeed: nothing implements it');
  assert.ok(err instanceof Trap, `expected a Trap, got ${err.constructor.name}: ${err.message}`);
  assert.match(err.message, /probe::unregistered/, 'the refusal must name the native');
});

test('a declared native with no runtime entry and a type argument refuses by name too', () => {
  // The shape reflect::fields::<T>() had: the type argument is what the checker resolves, and
  // there is still no runtime entry behind it. Same rule: name the native, do not crash.
  STD['probe::unregistered_generic'] = { params: [], ret: UNIT, typeArgs: 1 };
  STD['probe::unregistered_generic<int>'] = { params: [], ret: UNIT };
  let err = null;
  try {
    runSource('fn main() { probe::unregistered_generic::<int>(); }', { out: () => {} });
  } catch (e) {
    err = e;
  }
  assert.ok(err, 'the call should not succeed: nothing implements it');
  assert.ok(err instanceof Trap, `expected a Trap, got ${err.constructor.name}: ${err.message}`);
  assert.match(err.message, /unregistered_generic/, 'the refusal must name the native');
});
