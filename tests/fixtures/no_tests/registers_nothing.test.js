// A test file that registers NOTHING, committed on purpose.
//
// Its only case sits behind a condition that is false, so the module loads, the runner runs it, and
// the file contributes no cases of its own. node reports that as ONE PASSING TEST named after the
// file, with no skip line, and the run exits 0 - a whole file of coverage gone while the lane reads
// green. This file is the real thing tests/empty_file_gate.test.js hands to node and to the gate: a
// hand-written TAP string would only prove the gate matches text the test itself wrote.
//
// It lives under tests/fixtures/ and not under tests/, so tools/test-lanes.mjs does not put it in a
// lane. A file whose whole point is to be broken must not be in the pool the lanes run.
import test from 'node:test';
import assert from 'node:assert/strict';

// A property of the runtime rather than a constant, so nothing folds it away and the runner is
// never told the case existed: the module registers it or does not.
const supported = typeof globalThis.__ruu_never_defined__ !== 'undefined';

if (supported) {
  test('a case that never registers', () => {
    assert.equal(1, 1);
  });
}
