// The third honest state: a suite whose precondition was missing skips its cases and says so. It is
// not a pass over nothing, and it is not a refusal - the gate must tell it apart from both.
import test from 'node:test';
import { reportCases } from '../../helpers/cases.js';

test.skip('every name in the directory converts', () => {});

test.after(() => reportCases('zero-case-skipped', { skipped: true }));
