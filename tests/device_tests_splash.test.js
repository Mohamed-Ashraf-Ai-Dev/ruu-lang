// tools/device-tests-splash.sh against a stand-in adb (tests/fixtures/fake-adb.sh). What is under
// test is the script: that its assertions fire on a device where the launch screen holds, and that
// they actually catch each way the launch screen can be wrong, instead of printing PASS regardless.
//
// Two vocabularies meet here and they have different sources, so they are kept apart:
//
//   * the stand-in device speaks the wrapper's own log lines. Its good mode is a transcript of the
//     capture the emulator produced in run 48079768681, job 147532017750 (evidence artifact
//     16178223232, device-evidence/logcat-ruu.txt), where "gfx: up" was line 34 and the release was
//     line 42. The negative modes are composed, because no capture of a misbehaving device exists;
//     they stay inside the vocabulary that transcript proves.
//   * the script's messages below were observed by running the script against the stand-in, not
//     remembered. Each assertion quotes what it printed for that mode.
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
  assert.match(r.out, /^PASS: the launch cover came up #ff101418 before the program started$/m);
  assert.match(r.out, /^PASS: the launch cover and the window are the same colour \(#ff101418\)$/m);
  assert.match(r.out, /^PASS: the cover came up once, on the first surface, not again on a later one$/m);
  assert.match(r.out, /^PASS: the renderer came up \('gfx: up' at line \d+\)$/m);
  assert.match(r.out, /^PASS: the launch cover was released only after the renderer came up \(release line \d+, gfx up line \d+\)$/m);
  assert.match(r.out, /^7 passed, 0 failed, 0 skipped$/m);
});

test('the wrapper before the fix fails: it said nothing about the splash', () => {
  const r = run('splashblack');
  assert.notEqual(r.status, 0, 'a device with no splash log must not pass');
  assert.match(r.out, /^FAIL: the wrapper said nothing about the window background: this build is the one that leaves the root black$/m);
  assert.match(r.out, /^FAIL: the launch cover never came up, so the SurfaceView is black until the program's first frame$/m);
});

test('a second cover fails: the splash colour must not go over a running program', () => {
  const r = run('splashtwice');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /^FAIL: the cover came up 2 times: a later cover puts the splash colour over a running program$/m);
});

test('two colours fail: the launch screen must not change colour mid-start', () => {
  const r = run('splashmismatch');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /^FAIL: the launch cover \(#ff000000\) and the window \(#ff101418\) are different colours, so the launch screen changes colour mid-start$/m);
});

test('a cover released before the renderer came up fails: a black screen is not a drawn one', () => {
  const r = run('splashreleaseearly');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /^FAIL: the launch cover was released at line \d+, before the renderer came up at line \d+: the screen was handed back on a frame that was never displayed$/m);
});

test('an app that declares no splash skips with a reason and exits 0', () => {
  const r = run('splashnosplash');
  assert.equal(r.status, 0, r.out.slice(-2000));
  assert.match(r.out, /^SKIP: dev\.ruu\.splashdemo declares no splash, so there is no launch screen to hold \(window background #ff000000\)$/m);
  assert.match(r.out, /^SKIP: no splash was declared, so there is no launch cover to check$/m);
  // Nothing to hold does not mean nothing to check: the renderer is still asserted.
  assert.match(r.out, /^PASS: the renderer came up \('gfx: up' at line \d+\)$/m);
});
