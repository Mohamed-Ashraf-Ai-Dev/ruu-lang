// tools/device-tests-splash.sh against a stand-in adb (tests/fixtures/fake-adb.sh). What is under
// test is the script: that its assertions fire on a device where the launch screen holds, and that
// they actually catch the failure this work exists to fix - the wrapper that logged nothing about the
// splash and left the root black - instead of printing PASS regardless.
//
// The real device run is the CI job; this proves the script would notice if the device misbehaved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stub = join(root, 'tests/fixtures/fake-adb.sh');

function run(mode, pkg = 'dev.ruu.splashdemo') {
  const d = mkdtempSync(join(tmpdir(), `ruu-splash-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), readFileSync(stub, 'utf8'));
  chmodSync(join(bin, 'adb'), 0o755);
  const state = join(d, 'state');
  mkdirSync(state);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-splash.sh')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_ADB_STATE: state,
      FAKE_MODE: mode,
      FAKE_ADB_PKG: pkg,
      PACKAGE: pkg,
      OUT: join(d, 'evidence'),
      RUU_WAIT_S: '2',
    },
    encoding: 'utf8',
    timeout: 120000,
  });
  return { ...r, out: String(r.stdout) + String(r.stderr) };
}

test('a device where the launch screen holds: every assertion passes, exit 0', () => {
  const r = run('good');
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^PASS: the window background is the splash colour \(#ff101418\), not black$/m);
  assert.match(r.out, /^PASS: the surface was painted #ff101418 before the program started$/m);
  assert.match(r.out, /^PASS: the surface and the window are the same colour \(#ff101418\)$/m);
  assert.match(r.out, /^PASS: the surface was painted once, on the first surface, not again on a later one$/m);
  assert.match(r.out, /^5 passed, 0 failed, 0 skipped$/m);
});

test('the wrapper before the fix fails: it said nothing about the splash', () => {
  const r = run('splashblack');
  assert.notEqual(r.status, 0, 'a device with no splash log must not pass');
  assert.match(r.out, /^FAIL: the wrapper said nothing about the window background/m);
  assert.match(r.out, /^FAIL: the surface was never painted with the splash colour/m);
});

test('a second paint fails: the splash colour must not go over a running program', () => {
  const r = run('splashtwice');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /^FAIL: the surface was painted 2 times/m);
});

test('two colours fail: the launch screen must not change colour mid-start', () => {
  const r = run('splashmismatch');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /^FAIL: the surface \(#ff000000\) and the window \(#ff101418\) are different colours/m);
});

test('an app that declares no splash skips with a reason and exits 0', () => {
  const r = run('splashnosplash');
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^SKIP: dev\.ruu\.splashdemo declares no splash/m);
});
