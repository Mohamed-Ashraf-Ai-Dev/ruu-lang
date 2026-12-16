// The nightly's verdict must tell a broken harness from a broken compiler, in words and in code.
//
// The defect this pins: `node tools/indep/run.mjs` was missing from the tree, so every scheduled run
// died at "Cannot find module" with exit 1 - and the mapper turned exit 1 into "a finding: a
// divergence, a build failure, a hang". A workflow that could not start read as a compiler that
// produced wrong code, which is the one category a person acts on.
//
// Two-sided by construction: a broken harness must go red (exit 3) AND a real divergence must go red
// (exit 1), with different words. A test that only proved one of them would pass on a mapper that
// always says "a finding", and a mapper that always says "a finding" is exactly what shipped.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const VERDICT = join(ROOT, 'tools', 'nightly-verdict.sh');

const SUMMARY = '400 programs (seeds 5000..5399) x backends js,llvm,wasm';

function verdict(log, rc) {
  const dir = mkdtempSync(join(tmpdir(), 'nv-'));
  const path = join(dir, 'indep-nightly.log');
  writeFileSync(path, log);
  const r = spawnSync('bash', [VERDICT, path, String(rc)], { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

test('a harness that will not load is a workflow error, never a finding', () => {
  const { code, out } = verdict(
    "Error: Cannot find module '/home/runner/work/ruu-lang/ruu-lang/tools/indep/run.mjs'\n",
    1,
  );
  assert.equal(code, 3, 'a missing module must not exit 1, which is the finding code');
  assert.match(out, /WORKFLOW ERROR/);
  assert.match(out, /tools\/indep\/run\.mjs/, 'the missing file must be named');
  assert.doesNotMatch(out, /A FINDING/, 'a broken harness must never be reported as a finding');
});

test('a real divergence is a finding, and says so', () => {
  const { code, out } = verdict(`FINDING divergence [llvm] seed 5017 (types): 1 vs 2\n\n${SUMMARY}\n`, 1);
  assert.equal(code, 1);
  assert.match(out, /A FINDING/);
  assert.match(out, /divergence/);
  assert.match(out, /400 programs/, 'the summary that proves a corpus ran belongs in the line');
  assert.doesNotMatch(out, /WORKFLOW ERROR/);
});

test('an exit 1 with no run summary measured nothing, so it is a workflow error', () => {
  const { code, out } = verdict('Error: something died before the corpus ran\n', 1);
  assert.equal(code, 3, 'exit 1 without evidence of a run is not a finding');
  assert.match(out, /WORKFLOW ERROR/);
  assert.match(out, /no run summary/);
});

test('exit 2 is the harness, not the compiler', () => {
  const { code, out } = verdict(`SHORTFALL unit coverage below the floor\n\n${SUMMARY}\n`, 2);
  assert.equal(code, 2);
  assert.match(out, /THE HARNESS, not the compiler/);
});

test('a clean run is clean and says what ran', () => {
  const { code, out } = verdict(`${SUMMARY}\n`, 0);
  assert.equal(code, 0);
  assert.match(out, /no finding/);
  assert.match(out, /400 programs/);
});

test('a missing log is a workflow error, not a silent pass', () => {
  const r = spawnSync('bash', [VERDICT, join(mkdtempSync(join(tmpdir(), 'nv-')), 'absent.log'), '0'], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 3);
  assert.match(r.stdout + r.stderr, /WORKFLOW ERROR/);
});
