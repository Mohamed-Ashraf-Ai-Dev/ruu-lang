// The checker's pattern() dispatches on the pattern kind and, until this commit, had no case for a
// kind it did not know: it returned having done nothing. `info` is the object that decides whether
// the match is exhaustive and which names the arm binds, so an unknown kind was judged by answers
// it never earned - a partial pattern with no bindings, reported later as missing names rather than
// as what it is.
//
// The control is this file against the parent commit, where the call returns instead of throwing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Checker } from '../compiler/semantic/checker.js';

const st = { k: 'prim', name: 'int64' };
const info = () => ({ all: false, variants: new Set(), bools: new Set() });

test('a pattern kind the checker does not know throws, naming the kind and the position', () => {
  const c = new Checker({ file: 'fixture.ruu' });
  const i = info();
  assert.throws(
    () => c.pattern({ type: 'NotAPattern', line: 4, col: 9 }, st, i),
    (e) => {
      assert.match(e.message, /no case for a 'NotAPattern' pattern/);
      assert.match(e.message, /fixture\.ruu:4:9/);
      assert.match(e.message, /add one/);
      return true;
    },
  );
});

test('the pattern kinds that are handled still check as before', () => {
  const c = new Checker({ file: 'fixture.ruu' });
  const i = info();
  assert.doesNotThrow(() => c.pattern({ type: 'WildcardPattern', line: 1, col: 1 }, st, i));
  assert.equal(i.all, true, 'a wildcard still covers the arm');
  const j = info();
  assert.doesNotThrow(() => c.pattern({ type: 'LiteralPattern', value: { type: 'IntLit', value: 3, line: 2, col: 5 }, line: 2, col: 5 }, st, j));
  assert.equal(j.all, false, 'a literal is still not exhaustive');
});
