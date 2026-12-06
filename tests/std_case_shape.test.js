import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

// The case-mapping guard in its cheapest form: a sample of 270 code points across the cased blocks
// and the emoji block, on the interpreter only, with count and both hashes pinned. The bigger
// sweeps are tests/stdruu/case_sweep.ruu (every push, four backends) and case_sweep_full.ruu
// (on demand). This one is small enough for tests/smoke.txt, so the shape of the guard is always
// covered even when the bigger suites are not run.
test('case mapping shape: 270 sampled code points', () => {
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', 'tests/stdruu/case_sweep_smoke.ruu'],
    { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
});
