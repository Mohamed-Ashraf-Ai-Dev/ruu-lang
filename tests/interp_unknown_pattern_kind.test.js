// The interpreter's matches() dispatches on the pattern kind and, until this commit, answered
// `false` for a kind it did not know. That is an answer about the VALUE - "this pattern does not
// match it" - when the truth is that nobody asked the pattern anything. The arm falls through to
// the next arm, or to the non-exhaustive trap, and the program reports a value the author never
// wrote.
//
// The control is this file against the parent commit, where the call returns false.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeInterp, Trap } from '../compiler/interpreter/interpreter.js';

const interp = () => makeInterp('fn main() { print("x"); }', () => {});

test('a pattern kind the interpreter does not know traps instead of answering "does not match"', () => {
  const it = interp();
  assert.throws(
    () => it.matches({ type: 'NotAPattern', line: 3, col: 7 }, 1),
    (e) => {
      assert.ok(e instanceof Trap, 'expected a Trap, got ' + (e && e.constructor && e.constructor.name));
      assert.equal(e.kind, 'match');
      assert.match(e.message, /no case for a 'NotAPattern' pattern/);
      assert.match(e.message, /add one/);
      return true;
    },
  );
});

test('the pattern kinds that are handled still answer as before', () => {
  const it = interp();
  assert.equal(it.matches({ type: 'WildcardPattern' }, 1), true);
  assert.equal(it.matches({ type: 'LiteralPattern', value: { type: 'IntLit', value: 3, line: 1, col: 1 } }, 3), true);
  assert.equal(it.matches({ type: 'LiteralPattern', value: { type: 'IntLit', value: 3, line: 1, col: 1 } }, 4), false);
});
