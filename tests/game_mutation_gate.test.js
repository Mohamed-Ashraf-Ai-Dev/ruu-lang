import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Deliberately not from ./_fourway.js: this file tests a tool that has nothing to do with the Ruu
// toolchain, and importing the shared helper would make it refuse to run on a machine without zig.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// The mutation runner certifies other people's tests, so it has to be the first thing that cannot lie
// about itself. These tests put it on the path CI takes and prove all three of its refusals: a
// mutation that lands must go red, a replacement that changes nothing must be refused before it runs
// anything, and a search text that does not occur must be refused with the count it found. The probe
// file is outside the repo on purpose - it is a throwaway, and it also proves the tool restores bytes
// it has no git copy of.
const TOOL = join(ROOT, 'tools', 'webharness', 'mutate.mjs');
const dir = mkdtempSync(join(tmpdir(), 'ruu-mutate-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROBE = join(dir, 'probe.txt');
const BODY = 'alpha beta gamma\n';
writeFileSync(PROBE, BODY);

const probe = (...args) =>
  spawnSync(process.execPath, [TOOL, '--file', PROBE, '--allow-untracked', ...args], {
    encoding: 'utf8', cwd: ROOT, timeout: 60000,
  });

// The suite under mutation: it reads the probe file and fails when the mutation is in it.
// The last printf always runs and always passes. It is there so the test below can ask --expect to
// match text that appears in the output but in a PASSING line: matching the whole output would let
// that satisfy --expect, which is exactly the hole that let a mutation moving the wrong case
// report RED as intended.
const RUN = `grep -q BETA ${PROBE} && printf 'FAIL probe the mutation landed\\nFAILS 1\\n' || printf 'PASS probe untouched\\nFAILS 0\\n'; printf 'PASS a case that still passes\\n'`;

test('a mutation that lands goes red, and the file comes back byte for byte', () => {
  const r = probe('--from', 'beta', '--to', 'BETA', '--run', RUN, '--expect', 'probe the mutation landed');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /RED as intended/);
  assert.match(r.stdout, /sha256 [0-9a-f]{64} -> [0-9a-f]{64}/);
  assert.equal(readFileSync(PROBE, 'utf8'), BODY);
});

test('a replacement that leaves the file identical is refused before anything runs', () => {
  const r = probe('--from', 'beta', '--to', 'beta', '--run', RUN);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /byte-identical/);
  assert.equal(readFileSync(PROBE, 'utf8'), BODY);
});

test('a search text that does not occur is refused with the count it found', () => {
  const r = probe('--from', 'delta', '--to', 'DELTA', '--run', RUN);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /occurs 0 time\(s\)/);
  assert.equal(readFileSync(PROBE, 'utf8'), BODY);
});

test('a mutation that changes the file but leaves the suite green is not reported as red', () => {
  const r = probe('--from', 'gamma', '--to', 'GAMMA', '--run', RUN);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /NO FAILING CASE/);
  assert.equal(readFileSync(PROBE, 'utf8'), BODY);
});

test('--expect matches a failing line, not a passing one', () => {
  const r = probe('--from', 'beta', '--to', 'BETA', '--run', RUN, '--expect', 'a case that still passes');
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /none of them contains/);
  assert.equal(readFileSync(PROBE, 'utf8'), BODY);
});
