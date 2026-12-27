// PROOF ONLY. This file exists on the branch fix/lane-zero-proof and never lands.
//
// It is the row's scenario made real: a lane that asks for its whole file set and executes none of
// it. Every test here skips, and it skips for a reason tests/skip-allowlist.txt already carries
// (probe release-artefact: no dist/SHA256SUMS.txt beside the checkout), so the skip gate stays green
// on it. That leaves the lane with tests=success, skips=success, complete=true, fail=0 and an
// executed count of zero - which is exactly the lane the new zero guard has to fail.
import test from 'node:test';

test('proof: a lane whose every test skips has executed nothing', (t) => {
  t.skip('not run, this session needs dist: no dist/SHA256SUMS.txt beside the checkout, so no release has been built');
});
