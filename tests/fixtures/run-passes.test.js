// Fixture: a run that completes and passes. Used by tests/harness-completeness.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';

test('one', () => assert.equal(1, 1));
test('two', () => assert.equal(2, 2));
