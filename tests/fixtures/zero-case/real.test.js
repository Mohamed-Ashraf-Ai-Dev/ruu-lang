// The control that must pass: three real cases, counted, so the gate can tell "refused" from
// "refused everything".
import test from 'node:test';
import assert from 'node:assert/strict';
import { cases, reportCases } from '../../helpers/cases.js';

const names = ['alpha', 'beta', 'gamma'];

test('every name has content', () => {
  for (const name of cases('zero-case-real', names)) {
    assert.ok(name.length > 0);
  }
});

test.after(() => reportCases('zero-case-real'));
