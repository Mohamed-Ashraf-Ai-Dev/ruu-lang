// THE LANE, so the enumeration runs without anyone remembering to run it.
//
// tools/refusal-sites.mjs generates the places that assert a backend refuses something and builds
// every case the tree carries. It is worth nothing as a file that exists; it is worth something as a
// check that runs on the day a capability arrives and the refusal it removes is pinned in a third
// place nobody updated - which is exactly what cost a gate cycle on 29 December.
//
// TWO THINGS ARE ASSERTED, and the second is the one that keeps the first honest: the tool exits 0,
// AND it measured a non-zero number of sites and cases. A generator that finds nothing passes every
// check about what it found, so the floor is what stops a broken scan from reading as a clean tree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('every refusal case the tree carries still refuses, and the list is not empty', { timeout: 600000 }, () => {
  const r = spawnSync(process.execPath, [join(root, 'tools/refusal-sites.mjs'), '--measure'], { encoding: 'utf8', cwd: root });
  const out = `${r.stdout}${r.stderr}`;
  assert.equal(r.status, 0, `the refusal enumeration red: ${out.split('\n').filter((l) => /FAIL|failed: [1-9]/.test(l)).join('\n')}`);
  const measured = Number((/measured: (\d+), failed: 0/.exec(out) ?? [])[1]);
  const sites = Number((/refusal sites: (\d+) assertion lines/.exec(out) ?? [])[1]);
  const subjects = Number((/(\d+) tests whose subject is a refusal/.exec(out) ?? [])[1]);
  const docs = Number((/(\d+) lines in docs\/BACKENDS\.md/.exec(out) ?? [])[1]);
  // The floors are the shape of the tree on 9936feb0 (60 / 36 / 45 / 31), set below it so ordinary
  // editing does not red this and a scan that stopped looking does.
  assert.ok(measured >= 25, `the tool measured ${measured} cases: a scan that finds nothing passes every check about what it found`);
  assert.ok(sites >= 40, `the tool found ${sites} assertion lines in tests`);
  assert.ok(subjects >= 25, `the tool found ${subjects} tests whose subject is a refusal`);
  assert.ok(docs >= 35, `the tool found ${docs} lines in docs/BACKENDS.md`);
});
