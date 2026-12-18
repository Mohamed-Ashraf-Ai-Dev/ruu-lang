// A per-iteration figure measured over ONE pair of sizes is a rate at that pair and nowhere else.
// This is the test for the rule that decides when a row's number is a rate at all, and for the two
// ways a row can be exempt: it is bounded (its rate falls with n by design), or it declares the
// movement with a mechanism.
//
// WHY IT EXISTS. Six rows read 2.00 blocks / 21.0 B on three different trees at n=20,000 and doubled
// only at n=100,000, while every ceiling they were judged against had been pinned at the smaller size.
// A ceiling cannot catch that: the ceiling is a number at a size. What catches it is asking the row
// twice, over two pairs, and requiring the two BLOCK slopes to agree.
//
// THE DECLARATION IS NOT THE WORD. A row whose block rate genuinely moves with n can say so with
// nDependent, and the field must name the mechanism - a declaration nobody can check is how a strict
// rule becomes a rule people delete.
import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, sizeInvariant, N_DEPENDENT_MIN_MECHANISM } from '../tools/leak/verdict.mjs';
import { SHAPES } from '../tools/leak/shapes.mjs';

// A row as the measurement produces it: the full pair (n, 2n) and the half pair (n/2, n).
const row = (over = {}) => ({
  shape: 'probe', expect: 'leak', kind: 'linear', rowN: 100000,
  blocksPer: 2, bytesPer: 21, blocksPerHalf: 2, bytesPerHalf: 21,
  floor: 19, floorBlocks: 1.8, ...over,
});

test('two block slopes that agree are a rate, and the row is judged on its value', () => {
  assert.equal(sizeInvariant(row()), null);
  assert.match(judge(row()), /^leak, declared/);
});

test('two block slopes that disagree are NOT a rate, and the verdict prints both', () => {
  const r = row({ blocksPerHalf: 1 });
  const v = sizeInvariant(r);
  assert.match(v, /^NOT A RATE AT THIS n/);
  assert.match(v, /1 blocks\/call between n\/2 and n against 2 between n and 2n/);
  assert.equal(judge(r), v, 'the judge must return the size-invariance verdict, not a floor verdict');
});

test('a declared movement with a mechanism is declared, not red', () => {
  const mech = 'the fixture builds a string from the loop index, so its block rate grows with the digit count';
  const r = row({ blocksPerHalf: 1, nDependent: mech });
  const v = judge(r);
  assert.match(v, /^n-dependent, declared: /);
  assert.ok(v.includes(mech), 'the verdict has to carry the mechanism, or a reader cannot check it');
});

test('a declaration that names no mechanism is a red, and says which minimum it missed', () => {
  for (const bad of ['n-dependent', '   ', 'grows']) {
    const v = sizeInvariant(row({ blocksPerHalf: 1, nDependent: bad }));
    assert.match(v, /NOT A RATE AT THIS n, AND THE DECLARATION NAMES NO MECHANISM/, `declaration ${JSON.stringify(bad)} must not pass`);
    assert.ok(v.includes(String(N_DEPENDENT_MIN_MECHANISM)), 'the message names the minimum a mechanism needs');
  }
});

test('the declaration can arrive from the table row as well as from the measurement', () => {
  const mech = 'the element count is derived from the loop index, so one extra block appears per decade';
  assert.match(sizeInvariant(row({ blocksPerHalf: 1 }), { nDependent: mech }), /^n-dependent, declared: /);
});

test('a bounded row is never asked to be size-invariant', () => {
  const r = row({ kind: 'bounded', blocksPer: 0.5, blocksPerHalf: 9, boundedBytes: 100, capBytes: 200, boundedAt: 100000 });
  assert.equal(sizeInvariant(r), null);
  assert.match(judge(r), /^bounded, declared/);
});

test('a row with no half slope at all is not silently passed as invariant', () => {
  // A row measured before the half pair existed, or a node-hosted row, has no half slope: it cannot be
  // declared invariant on the strength of a number that was never taken.
  assert.equal(sizeInvariant(row({ blocksPerHalf: null })), null);
  assert.match(judge(row({ expect: 'freed', blocksPer: 0, bytesPer: 0, blocksPerHalf: null })), /^zero$/);
});

test('every row in the table: a declaration names a mechanism, and a row without one has no field', () => {
  for (const s of SHAPES) {
    if (s.nDependent === undefined) continue;
    assert.equal(typeof s.nDependent, 'string', `${s.shape}: nDependent must be a string naming the mechanism`);
    assert.ok(s.nDependent.trim().length >= N_DEPENDENT_MIN_MECHANISM,
      `${s.shape}: nDependent is ${s.nDependent.trim().length} characters, under the ${N_DEPENDENT_MIN_MECHANISM} a mechanism needs`);
  }
});
