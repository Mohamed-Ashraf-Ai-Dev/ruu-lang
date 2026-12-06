// tools/device-tests-lifecycle.sh against a stand-in adb that plays back one Android session
// (tests/fixtures/fake-adb.sh). What is under test is the script: that its assertions fire on a
// good run, and that they actually catch the two failures this work exists to prevent - a rotation
// that restarts the program, and a missing <queries> entry - instead of printing PASS regardless.
//
// The real device run is the CI job; this proves the script would notice if the device misbehaved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stub = join(root, 'tests/fixtures/fake-adb.sh');

function run(mode, extraEnv = {}, opts = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-devtests-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  // A copy named adb, so the script finds it on PATH like a real one.
  writeFileSync(join(bin, 'adb'), readFileSync(stub));
  chmodSync(join(bin, 'adb'), 0o755);
  const state = join(d, 'state');
  mkdirSync(state);
  const shots = join(d, 'shots');
  const r = spawnSync('bash', [join(root, 'tools/device-tests-lifecycle.sh')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_ADB_STATE: state,
      FAKE_MODE: mode,
      // The hand-run names, unless the test is exercising the CI job's own environment.
      ...(opts.jobEnv ? {} : { RUU_PACKAGE: 'dev.ruu.lifecycle', SHOTS_DIR: shots }),
      RUU_WAIT_S: '2',
      ...extraEnv,
    },
    encoding: 'utf8',
    timeout: 180000,
  });
  return { ...r, out: String(r.stdout) + String(r.stderr), shots, state };
}

test('a device where everything works: every assertion passes, exit 0', () => {
  const r = run('good');
  assert.equal(r.status, 0, r.out.slice(-3000));
  assert.match(r.out, /^PASS: the package dev\.ruu\.lifecycle is installed$/m);
  assert.match(r.out, /^PASS: a VIEW intent at cold start reaches the program/m);
  assert.match(r.out, /^PASS: files\/link\.txt holds the uri before the program's first frame \(1 ruudemo:\/\/open\/cold\)$/m);
  assert.match(r.out, /^PASS: no write-before-the-files-directory warning/m);
  assert.match(r.out, /^PASS: main\(\) ran once \(boot=1\)$/m);
  assert.match(r.out, /^PASS: rotation to landscape reported a new size/m);
  // The line the script actually prints. It used to assert "the program was not restarted by the
  // rotation", which no run of the script has ever printed - the script says the rotation did not
  // restart the program, and names the boot value it compared. Asserting a message that does not
  // exist is a test that cannot fail for the reason it claims to test.
  assert.match(r.out, /^PASS: the rotation did not restart the program \(boot=1 before and after\)$/m);
  assert.match(r.out, /^PASS: same process after the rotation/m);
  assert.match(r.out, /^PASS: rotating back reported portrait again/m);
  assert.match(r.out, /^PASS: the pointer path delivered events/m);
  assert.match(r.out, /^PASS: back popped one screen and the app stayed up/m);
  assert.match(r.out, /^PASS: open_app found the declared package/m);
  assert.match(r.out, /^PASS: a warm link reached the running program without a restart/m);
  assert.match(r.out, /^PASS: the router's finish took the activity down/m);
  assert.match(r.out, /^UNPROVEN: a two-finger pinch\/rotate/m);
  assert.doesNotMatch(r.out, /^FAIL: /m);
  // The clean-up has to reach the device: no `sh -c` form, which real adb turns into `sh -c rm`.
  assert.ok(!existsSync(join(r.state, 'sh_c_used')), 'the script must not rely on sh -c for a clean-up');
  // Evidence lands in the directory the script named.
  assert.ok(existsSync(join(r.shots, 'log.txt')));
  assert.ok(existsSync(join(r.shots, 'report.txt')));
  assert.ok(existsSync(join(r.shots, '01-cold-link.png')));
  assert.ok(existsSync(join(r.shots, 'logcat.txt')));
  // The wrapper's raw event lines: a count of 0 is only diagnosable with them in the artifact.
  assert.match(readFileSync(join(r.shots, 'chan_evt.txt'), 'utf8'), /ptouch down 0 200 800/);
  assert.match(readFileSync(join(r.shots, 'report.txt'), 'utf8'), /^initlink=ruudemo:\/\/open\/cold$/m);
});

test('a rotation that restarts the program: the script fails and says why', () => {
  const r = run('restart');
  assert.equal(r.status, 1, r.out.slice(-3000));
  // The script names both boot values now ("boot=1 -> boot=2") and says what it means, so the
  // assertion follows the message rather than the message being held back to match the assertion.
  assert.match(r.out, /^FAIL: the rotation restarted the program \(boot=1 -> boot=2\): main\(\) ran again/m);
  assert.match(r.out, /^FAIL: the process changed across the rotation/m);
  assert.match(r.out, /^FAIL: no resize event after rotating to landscape/m);
  // The summary counts the failures and keeps UNPROVEN distinct from them.
  // Four counts, not three: the summary gained a skipped column, so the regex has to say so or it
  // matches a line the script no longer prints.
  assert.match(r.out, /^== result: \d+ passed, [1-9]\d* failed, \d+ skipped, \d+ unproven \(not passes; see == unproven\)$/m);
  // The unproven assertion is repeated under its own heading, so it cannot be counted as a pass.
  assert.match(r.out, /^== unproven: \d+ assertion\(s\) this run did not prove$/m);
  assert.match(r.out, /^    - a two-finger pinch\/rotate/m);
});

test('the CI job\'s environment: RUU_DEVICE_PACKAGE, RUU_DEVICE_APK and RUU_DEVICE_OUT drive the run', () => {
  // .github/workflows/ci.yml exports these three names, not the hand-run ones. A script that read
  // only RUU_PACKAGE would assert about dev.ruu.lifecycle while the job installed something else,
  // and its screenshots would land outside the uploaded artifact.
  const d = mkdtempSync(join(tmpdir(), 'ruu-devtests-jobby-'));
  const out = join(d, 'device');
  mkdirSync(out, { recursive: true });
  const apk = join(d, 'dev.ruu.lifecycle-debug.apk');
  writeFileSync(apk, 'not a real apk');
  const r = run('good', { RUU_DEVICE_PACKAGE: 'dev.ruu.lifecycle', RUU_DEVICE_APK: apk, RUU_DEVICE_OUT: out }, { jobEnv: true });
  assert.equal(r.status, 0, r.out.slice(-3000));
  // The log says which package it tested and which it expected, so a mismatch is visible.
  assert.match(r.out, /testing package dev\.ruu\.lifecycle \(this script's own example is dev\.ruu\.lifecycle\)/);
  // Evidence inside the directory the job uploads, not in the checkout.
  assert.ok(existsSync(join(out, 'lifecycle', 'log.txt')), 'log.txt under $RUU_DEVICE_OUT/lifecycle');
  assert.ok(existsSync(join(out, 'lifecycle', '01-cold-link.png')));
  assert.ok(existsSync(join(out, 'lifecycle', 'report.txt')));
  assert.match(r.out, /^PASS: rotation to landscape reported a new size/m);
});

test('a device that already ran the program: the clean-up works and the run still starts at boot=1', () => {
  // The CI job launches the app five seconds before the script runs, so runs.txt already says 1. A
  // clean-up that silently does nothing leaves it there, the script reads boot=2 on its first start,
  // and every later assertion inherits it - which is what the first device run showed.
  const r = run('dirty');
  assert.equal(r.status, 0, r.out.slice(-3000));
  assert.match(r.out, /^PASS: main\(\) ran once \(boot=1\)$/m);
  assert.ok(!existsSync(join(r.state, 'sh_c_used')));
});

test('a clean-up that does nothing: boot=2 is caught, not blamed on the rotation', () => {
  // The same device, with the app's files left behind: the script must fail at the first boot check.
  const r = run('dirtyfail');
  assert.equal(r.status, 1, r.out.slice(-3000));
  assert.match(r.out, /^FAIL: boot is not 1/m);
});

test('a link.txt with the wrong uri: FAIL, because a wrong link is as broken as none', () => {
  const r = run('badlink');
  assert.equal(r.status, 1, r.out.slice(-3000));
  assert.match(r.out, /^FAIL: files\/link\.txt carries the wrong uri: '1 ruudemo:\/\/open\/other'/m);
});

test('a write before the files directory exists: named from crashlog.txt, not ignored', () => {
  const r = run('crashlog');
  assert.equal(r.status, 1, r.out.slice(-3000));
  assert.match(r.out, /^FAIL: the wrapper wrote before its files directory existed: atomicWrite link\.txt: no files directory yet$/m);
});

test('an example this script does not know: FAIL naming the dispatch input, not a SKIP', () => {
  // This used to expect a SKIP, and the SKIP was legitimate for what it was written for: the job
  // installs one APK and hands the same package to both device scripts, so a bridge-lane run must
  // not go red because the lifecycle assertions are about another app.
  //
  // What it cost is what made it wrong. A job that installed the wrong app, or named the wrong
  // example, ended with "0 passed, 0 failed" and an exit code of 0: a green that asserted nothing,
  // which is the same failure shape as a test that waits for a line no build prints. The script
  // now refuses to be that green - it fails, says the package does not declare the link scheme,
  // and names the dispatch input that would have made it right. The expectation moves with it; the
  // SKIP is not restored.
  const r = run('wrongapp', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridge', FAKE_ADB_PKG: 'dev.ruu.bridge' });
  assert.equal(r.status, 1, r.out.slice(-3000));
  assert.match(r.out, /^FAIL: dev\.ruu\.bridge does not declare the ruudemo:\/\/ link scheme, so it is not examples\/android-lifecycle$/m);
  assert.match(r.out, /^FAIL: nothing was asserted; run this job with device-test-example: examples\/android-lifecycle$/m);
  assert.match(r.out, /^== result: 0 passed, 1 failed, 0 unproven \(failed: dev\.ruu\.bridge is not dev\.ruu\.lifecycle\)$/m);
  // Nothing was counted as proved, and nothing was silently skipped into a pass.
  assert.doesNotMatch(r.out, /^PASS: /m);
  assert.doesNotMatch(r.out, /^SKIP: /m);
});

test('a missing <queries> entry: the script fails on open_app', () => {
  const r = run('noqueries');
  assert.equal(r.status, 1, r.out.slice(-3000));
  assert.match(r.out, /^FAIL: open_app failed with open=channel::open no_handler/m);
});
