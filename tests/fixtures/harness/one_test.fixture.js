// The control: a test file that declares one passing test, so the same runner has to keep saying ok
// when there is something to be ok about.
import test from 'node:test';
import assert from 'node:assert/strict';

test('one test that passes', () => {
  assert.equal(1, 1);
});
