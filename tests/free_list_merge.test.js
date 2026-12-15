// mergeFieldFrees is the union two ownership free lists go through when one binding gets records from
// more than one rule. It is a pure function over two lists, so the case that cannot be reached from a
// Ruu program yet - two records naming DIFFERENT sub-fields of the same nested field - can still be
// tested here, and that is the case the recursion exists for.
//
// Why a unit test rather than an end-to-end fixture: an end-to-end case would prove the FRONT END can
// produce the shape, which nobody is asking. This proves that when the shape arrives the merge keeps
// both sub-lists, which is what the commit is about. The end-to-end case stays on the list for
// whoever finds the rule pair that produces it.
//
// The union itself is proved elsewhere: tests/kit/theme_rtl.ruu carried index 12 and 13 twice on one
// binding and died "free(): double free detected in tcache 2" before this merge; it prints its four
// lines now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeFieldFrees } from '../compiler/backend/llvm.js';

test('two entries at one index both carrying sub-lists keep BOTH sub-lists', () => {
  const a = [{ index: 12, kind: 'struct', sub: [{ index: 7, kind: 'string' }] }];
  const b = [{ index: 12, kind: 'struct', sub: [{ index: 8, kind: 'string' }] }];
  const out = mergeFieldFrees(a, b);
  assert.equal(out.length, 1, 'one entry for index 12');
  assert.equal(out[0].index, 12);
  const sub = out[0].sub.map((e) => e.index).sort((x, y) => x - y);
  assert.deepEqual(sub, [7, 8], 'both sub-fields must still be freed');
});

test('the same bare index twice collapses to one entry', () => {
  const out = mergeFieldFrees([{ index: 3, kind: 'string' }], [{ index: 3, kind: 'string' }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].index, 3);
});

test('an entry that walks into a block wins over one that does not, at the same index', () => {
  const out = mergeFieldFrees([{ index: 5, kind: 'string' }], [{ index: 5, kind: 'struct', sub: [{ index: 1, kind: 'string' }] }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, 'struct');
  assert.deepEqual(out[0].sub.map((e) => e.index), [1]);
});

test('a field that appears once is kept once - the merge cannot pass by emptying the list', () => {
  const out = mergeFieldFrees([{ index: 1, kind: 'string' }, { index: 2, kind: 'struct', sub: [] }], []);
  assert.deepEqual(out.map((e) => e.index), [1, 2]);
});

test('the inputs are not mutated', () => {
  const a = [{ index: 12, kind: 'struct', sub: [{ index: 7, kind: 'string' }] }];
  const b = [{ index: 12, kind: 'struct', sub: [{ index: 8, kind: 'string' }] }];
  mergeFieldFrees(a, b);
  assert.deepEqual(a[0].sub.map((e) => e.index), [7]);
  assert.deepEqual(b[0].sub.map((e) => e.index), [8]);
});
