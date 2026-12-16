// The in-suite half of the rule: a suite that iterates a collection with the default floor refuses at
// the loop, so it goes red in whatever lane runs it, with no gate needed. Proved by
// tests/zero_case_gate.test.js running this file and reading the message.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cases } from '../../helpers/cases.js';

test('every name in the directory converts', () => {
  for (const name of cases('zero-case-throws', [])) {
    assert.ok(name.length > 0);
  }
});
