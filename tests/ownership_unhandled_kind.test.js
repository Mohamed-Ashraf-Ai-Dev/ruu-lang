// The ownership pass dispatches on expression node kind with a switch. A kind it does not know used
// to fall out of the switch and be skipped in silence - which is how `print("{np.len()}")` stayed
// readable after `np` was moved: `Interp` was simply not a case. That silence is the defect, not the
// one node kind that happened to expose it, so an unknown kind now stops the compiler and names
// itself. Adding a node kind to the parser is then a test failure here, not a soundness hole found
// later by whatever frees the second owner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Ownership } from '../compiler/semantic/ownership.js';

// The pass fills these in when it enters a function; a dispatcher test calls it directly, so the
// empty versions stand in for "a function with no bindings and nothing moved yet".
function pass() {
  const p = new Ownership({}, { path: 'fixture.ruu' });
  p.locals = new Map();
  p.state = { moved: new Map(), borrows: [], refs: new Map(), tuples: new Map(), targets: new Map(), dangling: new Map(), placeRefs: new Map(), danglingPlaces: new Map() };
  p.refValues = new Map();
  p.tupleValues = new Map();
  p.targetValues = new Map();
  p.danglingValues = new Map();
  return p;
}

test('an expression kind the pass does not handle throws, naming the kind and the position', () => {
  assert.throws(
    () => pass().expr({ type: 'NotARealKind', line: 7, col: 3 }, false),
    (e) => {
      assert.match(e.message, /does not handle a 'NotARealKind' expression/);
      assert.match(e.message, /fixture\.ruu:7:3/);
      assert.match(e.message, /add a case for it/);
      return true;
    },
  );
});

test('a literal needs no case and does not throw', () => {
  assert.doesNotThrow(() => pass().expr({ type: 'IntLit', value: 1, line: 1, col: 1 }, false));
  assert.doesNotThrow(() => pass().expr({ type: 'StringLit', value: 'x', line: 1, col: 1 }, false));
});

test('a handled kind does not throw', () => {
  assert.doesNotThrow(() => pass().expr({ type: 'Path', segments: ['nothing'], line: 2, col: 5 }, false));
});
