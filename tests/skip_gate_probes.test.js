// The skip allowlist has to prove its own entries.
//
// A skip reason in tests/skip-allowlist.txt is a promise that a capability cannot be present here.
// Two promises had already expired when this was written - "no filesystem on wasm" outlived the
// wasm sandbox, "no chrome on this machine" outlived Chrome being installed - and both kept the
// lane reading green on tests nobody ran. So every entry now carries a probe, the gate runs every
// probe on every invocation, and a probe is the attempt the reason says would fail, made for real.
//
// This file pins both sides of that: with the capabilities really absent the gate passes and says
// what it tried, and with one of them present the gate fails and names the entry to delete. The
// second half is the part that matters - an allowlist that only ever prints "allowed" is the same
// defect one level up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GATE = join(ROOT, 'tools', 'skip-gate.mjs');
const gate = (env = {}) => spawnSync(process.execPath, [GATE], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });

test('every allowlist entry proves its own absence, and the proof is printed', () => {
  const r = gate();
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /probe android-sdk: .*capability absent, entry stands/);
  assert.match(r.stdout, /probe jdk-android-jar: .*capability absent, entry stands/);
});

test('a capability that is present makes the entry red instead of quietly skipping', () => {
  // An Android SDK directory that exists is the whole of what the entry promises cannot happen:
  // the probe must notice, name the entry, and fail. Nothing about the tree changes.
  const sdk = mkdtempSync(join(tmpdir(), 'ruu-fake-sdk-'));
  try {
    const r = gate({ ANDROID_HOME: sdk });
    assert.equal(r.status, 1, 'a present capability must fail the gate, not be excused');
    assert.match(r.stdout, /probe android-sdk: .*CAPABILITY PRESENT/, 'the proof of presence is printed');
    assert.match(r.stderr, /name a capability that is present/);
    assert.match(r.stderr, /no Android SDK here: set ANDROID_HOME to check this/);
  } finally {
    rmSync(sdk, { recursive: true, force: true });
  }
});
