// A deliberate zero-work suite: it declares that it may run nothing (floor 0) and then runs nothing,
// so it reports a pass while executing no case. It is not part of the tree's run - it exists so
// tests/zero_case_gate.test.js can prove the gate refuses a zero count even when the suite is honest
// about it. If this file ever reads OK under the gate, the gate has stopped working.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cases, reportCases } from '../../helpers/cases.js';

test('every name in the directory converts', () => {
  for (const name of cases('zero-case-empty', [], { floor: 0 })) {
    assert.ok(name.length > 0);
  }
});

test.after(() => reportCases('zero-case-empty'));
