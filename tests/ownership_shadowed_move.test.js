// state.moved is keyed by a path STRING, so a binding that shadows another one shares its key. Two
// halves of one defect came from that, and both are asserted here because they fail in opposite
// directions:
//   - a legal program was REFUSED: the inner binding's move of `outer.inner.xs` was reported against
//     the outer binding, because both are the key "outer.inner.xs";
//   - and the outer binding's own move was then missed, because the inner one had cleared the key.
// A false refusal annoys somebody; a missed double move frees a live value.
//
// The fix keeps the key format (binding identity in the key is its own item, with fixtures per
// direction written first) and makes the two ends of a binding's life agree: a declaration starts
// with no moved state of its own, and a block that ends puts back the state of whatever it shadowed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

const PRELUDE = `struct Inner { xs: Vec<int32> }
struct Outer { inner: Inner }
fn make() -> Outer { return Outer { inner: Inner { xs: Vec::from([1, 2]) } }; }
fn eat(xs: Vec<int32>) -> int32 { return xs.len() as int32; }
`;

// The recorded program. The outer field is moved once per iteration, which is a double move on the
// second pass and must be refused; the INNER binding's move is its own and must not be refused.
const SHADOWED = `${PRELUDE}fn main() {
  var i: int32 = 0; var acc: int32 = 0;
  let outer = make();
  while i < 600 {
    acc += eat(outer.inner.xs);
    {
      let outer = make();
      acc += eat(outer.inner.xs);
    }
    i = i + 1;
  }
  print("done {acc}");
}
`;

// The same shape with the outer move removed: nothing but the shadowed binding moves, so this must
// be accepted outright. Without it, "the inner one is not refused" could be satisfied by refusing
// nothing at all.
const SHADOW_ONLY = `${PRELUDE}fn main() {
  var i: int32 = 0; var acc: int32 = 0;
  while i < 600 {
    {
      let outer = make();
      acc += eat(outer.inner.xs);
    }
    i = i + 1;
  }
  print("done {acc}");
}
`;

// The unshadowed double move in a straight line: the same field consumed twice, no shadow involved.
const DOUBLE = `${PRELUDE}fn main() {
  let outer = make();
  var acc: int32 = eat(outer.inner.xs);
  acc += eat(outer.inner.xs);
  print("done {acc}");
}
`;

test('a shadowed binding is not refused for the outer binding\'s move', () => {
  const r = checkSource(SHADOWED);
  const moves = r.diagnostics.filter((d) => d.code === 'E0701');
  // One refusal, and it is the OUTER binding's second-iteration move at line 9 - not the inner
  // binding's at line 12, which is the false refusal this pins.
  assert.equal(moves.length, 1, `expected exactly one E0701, got ${JSON.stringify(r.diagnostics)}`);
  assert.equal(moves[0].line, 9, `the refusal must be the outer binding's: ${JSON.stringify(moves[0])}`);
  assert.ok(!r.diagnostics.some((d) => d.line === 12), `the inner binding must not be refused: ${JSON.stringify(r.diagnostics)}`);
});

test('the shadow alone is accepted', () => {
  const r = checkSource(SHADOW_ONLY);
  assert.deepEqual(r.diagnostics.filter((d) => d.code === 'E0701'), [], JSON.stringify(r.diagnostics));
});

test('the unshadowed double move still refuses', () => {
  const r = checkSource(DOUBLE);
  const moves = r.diagnostics.filter((d) => d.code === 'E0701');
  assert.equal(moves.length, 1, `expected one E0701, got ${JSON.stringify(r.diagnostics)}`);
  assert.equal(moves[0].line, 8, `the second move is the refusal: ${JSON.stringify(moves[0])}`);
});

// The cases directory: programs whose ownership behaviour is pinned as data rather than as a string
// in this file. `expect-refusal: <line>` in the header names the line that must carry the E0701, and
// a case with no such line must be accepted outright. It fails when empty, so an empty set cannot
// make a widening look safe.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const CASES = join(import.meta.dirname, 'ownership_move_cases');
const caseFiles = readdirSync(CASES).filter((f) => f.endsWith('.ruu')).sort();
assert.ok(caseFiles.length > 0, `no cases in ${CASES}`);
for (const name of caseFiles) {
  test(`case: ${name}`, () => {
    const src = readFileSync(join(CASES, name), 'utf8');
    const want = [...src.matchAll(/^\/\/ expect-refusal: (\d+)$/gm)].map((m) => Number(m[1]));
    const r = checkSource(src);
    const moves = r.diagnostics.filter((d) => d.code === 'E0701' || d.code === 'E0700');
    if (want.length === 0) {
      assert.deepEqual(moves, [], `${name} must be accepted: ${JSON.stringify(r.diagnostics)}`);
      return;
    }
    assert.deepEqual(moves.map((d) => d.line), want, `${name} refusals: ${JSON.stringify(r.diagnostics)}`);
  });
}
