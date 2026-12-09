// The aggregate half of the owned-return rule, and the non-retaining list beside it. Both tables are
// exception lists with the same discipline: a row enables something only when it says what backs it.
// This test is what stops a table from becoming a list of assertions - every row must carry an
// evidence kind, and the gates must refuse a row that does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OWNED_AGG_RETURNS, OWNED_NON_RETAINING, ownedAggReturn, nonRetainingCallee } from '../tools/leak/owned_returns.mjs';

const isAgg = (t) => !!t && t.k === 'named';
const aggTy = { k: 'named', kind: 'struct', name: 'Body' };
const primTy = { k: 'prim', name: 'int64' };

test('every owned aggregate-return row states its evidence', () => {
  assert.ok(OWNED_AGG_RETURNS.size > 0);
  for (const [name, row] of OWNED_AGG_RETURNS) {
    assert.equal(row.kind, 'fresh', `${name} is in the owned table without kind fresh`);
    assert.equal(typeof row.evidence, 'string', `${name} has no evidence kind`);
    assert.ok(row.evidence.length > 0, `${name} has an empty evidence kind`);
    assert.equal(typeof row.why, 'string', `${name} has no why`);
    assert.ok(row.why.length > 0, `${name} has an empty why`);
  }
});

test('every non-retaining row states its evidence', () => {
  assert.ok(OWNED_NON_RETAINING.size > 0);
  for (const [name, row] of OWNED_NON_RETAINING) {
    assert.equal(typeof row.evidence, 'string', `${name} has no evidence kind`);
    assert.ok(row.evidence.length > 0, `${name} has an empty evidence kind`);
    assert.equal(typeof row.why, 'string', `${name} has no why`);
  }
});

test('a row without evidence is refused, in both gates', () => {
  const noEvidence = new Map([['some::call', { kind: 'fresh', why: 'because' }]]);
  assert.equal(ownedAggReturn('some::call', aggTy, isAgg, noEvidence), null);
  assert.equal(nonRetainingCallee('some::call', new Map([['some::call', { why: 'because' }]])), null);
});

test('the aggregate gate opens only for an owning aggregate result', () => {
  assert.ok(ownedAggReturn('core::clone', aggTy, isAgg));
  assert.equal(ownedAggReturn('core::clone', primTy, isAgg), null, 'a scalar result has no block to own');
  assert.equal(ownedAggReturn('not::a::row', aggTy, isAgg), null, 'no row, no free');
});
