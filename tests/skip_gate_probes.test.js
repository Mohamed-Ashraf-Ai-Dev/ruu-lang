// The skip allowlist has to prove its own entries.
//
// A skip reason in tests/skip-allowlist.txt is a promise that a capability cannot be present here.
// Two promises had already expired when this was written - "no filesystem on wasm" outlived the
// wasm sandbox, "no chrome on this machine" outlived Chrome being installed - and both kept the
// lane reading green on tests nobody ran. So every entry now carries a probe, the gate runs every
// probe on every invocation, and a probe is the attempt the reason says would fail, made for real.
//
// This file pins both sides of that. The tree's own allowlist is empty on purpose - the two entries
// it used to carry were proven false by their own probes on a hosted runner - so the two directions
// are pinned against a temporary allowlist the test writes, handed to the gate through
// RUU_SKIP_ALLOWLIST: with the capability really absent the entry stands and the gate prints what it
// tried, and with the capability present the gate goes red and names the entry to delete. The second
// half is the part that matters - an allowlist that only ever prints "allowed" is the same defect one
// level up. The environment is controlled through PATH, HOME and RUU_SYSTEM_ANDROID_SDK so the answer
// does not depend on what the machine running this happens to have installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GATE = join(ROOT, 'tools', 'skip-gate.mjs');
const ALLOW = join(ROOT, 'tests', 'skip-allowlist.txt');
const gate = (env = {}) => spawnSync(process.execPath, [GATE], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });

// The two entries the tree used to carry, with their probes. They are no longer true of a hosted
// runner, which is why they are not in the real file; as a temporary allowlist they are exactly what
// proves the gate can still tell an absent capability from a present one.
const TWO_ENTRIES = [
  'no Android SDK here: set ANDROID_HOME to check this  # capability: ANDROID_HOME; probe: android-sdk',
  'no Java compiler, android.jar or d8 here  # capability: ANDROID_HOME plus a JDK; probe: jdk-android-jar',
].join('\n') + '\n';

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-skip-probe-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function withAllowlist(text, fn) {
  return withTempDir((dir) => {
    const file = join(dir, 'skip-allowlist.txt');
    writeFileSync(file, text);
    return fn(file, dir);
  });
}

test('the tree carries only the two release-procedure entries, and the gate says so', () => {
  const entries = readFileSync(ALLOW, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  // The two the tree keeps are the release build on INSTALL.md and the verification that reads it: a
  // hosted runner has no network and no cache, so the build cannot run there and the verification has
  // nothing to check. Both are printed as exemptions on every run, which is what keeps them visible.
  // Anything else here would be an entry nobody proved.
  assert.equal(entries.length, 2, `tests/skip-allowlist.txt carries ${entries.length} entries, and the tree keeps two: the release build and its verification`);
  for (const line of entries) {
    assert.match(line, /  # capability: .+; probe: [A-Za-z0-9-]+; ci-exempt: .+/, `an entry has to name a capability, a probe and why CI cannot have it: ${line}`);
  }
  const r = gate();
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /skip-gate: no TAP files given, so only the allowlist probes were checked/);
});

test('with the capability really absent the entry stands, and the proof is printed', () => {
  withAllowlist(TWO_ENTRIES, (file, dir) => {
    const empty = join(dir, 'empty-path');
    const home = join(dir, 'home');
    mkdirSync(empty);
    mkdirSync(home);
    const r = gate({
      RUU_SKIP_ALLOWLIST: file,
      // Nothing on PATH, no home SDK, and an image path that does not exist: the probe must find
      // no SDK and no javac, and say what it tried.
      PATH: empty,
      HOME: home,
      ANDROID_HOME: '',
      ANDROID_SDK_ROOT: '',
      RUU_SYSTEM_ANDROID_SDK: join(dir, 'no-sdk-here'),
    });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /probe android-sdk: .*capability absent, entry stands/);
    assert.match(r.stdout, /probe jdk-android-jar: .*capability absent, entry stands/);
    assert.match(r.stdout, /ANDROID_HOME unset/);
    assert.match(r.stdout, /d8 not on PATH/);
  });
});

test('a capability that is present makes the entry red instead of quietly skipping', () => {
  withAllowlist(TWO_ENTRIES, (file, dir) => {
    const sdk = join(dir, 'fake-sdk');
    mkdirSync(sdk);
    // An Android SDK directory that exists is the whole of what the entry promises cannot happen:
    // the probe must notice, name the entry, and fail. Nothing about the tree changes.
    const r = gate({ RUU_SKIP_ALLOWLIST: file, ANDROID_HOME: sdk });
    assert.equal(r.status, 1, 'a present capability must fail the gate, not be excused');
    assert.match(r.stdout, /probe android-sdk: .*CAPABILITY PRESENT/, 'the proof of presence is printed');
    assert.match(r.stderr, /name a capability that is present/);
    assert.match(r.stderr, /no Android SDK here: set ANDROID_HOME to check this/);
  });
});

test('an entry that carries no probe is a failure, not an entry', () => {
  withAllowlist('no Android SDK here: set ANDROID_HOME to check this  # capability: ANDROID_HOME\n', (file) => {
    const r = gate({ RUU_SKIP_ALLOWLIST: file });
    assert.equal(r.status, 1, 'an entry that cannot prove its own absence must not be allowed');
    assert.match(r.stderr, /cannot prove that the capability is absent/);
    assert.match(r.stderr, /no `probe: <id>` in its note/);
  });
});
