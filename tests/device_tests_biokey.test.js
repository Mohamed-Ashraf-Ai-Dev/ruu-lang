// tools/device-tests-biokey.sh against a stand-in adb. What is under test is the SCRIPT: that a key
// created, a prompt that sealed and opened, and the bytes coming back are a pass; that a platform
// with nothing enrolled is reported as an answer rather than as a failure or as UNPROVEN; and that a
// keystore that refuses, or a round trip that loses the contents, is a FAIL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PREFIX = '12-17 16:02:11.123  1234  1234 I ruu     : ';
const lines = (arr) => arr.map((l) => PREFIX + l).join('\n');

const SEALED = lines([
  'state0=nokey', 'create=created ruu-probe', 'state1=key',
  'seal=asked 1', 'seal_word=sealed 42',
  'open=asked 2', 'open_word=opened 42', 'same=true', 'ready=1',
]);
const NO_BIOMETRIC = lines([
  'state0=nokey', 'create=created ruu-probe', 'state1=key',
  'seal=asked 1', 'seal_word=unavailable', 'ready=1',
]);
const REFUSED = lines([
  'state0=nokey', 'create=ERR channel::biokey java.lang.SecurityException: Must have USE_BIOMETRIC permission.',
  'state1=nokey', 'seal=ERR channel::biokey no key', 'ready=1',
]);
const NO_WRAPPER = lines([
  'state0=ERR channel::no_dir GFX_DIR is not set: not running inside the Android wrapper',
  'create=ERR channel::no_dir GFX_DIR is not set: not running inside the Android wrapper',
  'state1=ERR channel::no_dir GFX_DIR is not set: not running inside the Android wrapper',
  'seal=ERR channel::no_dir GFX_DIR is not set: not running inside the Android wrapper',
  'ready=1',
]);
const LOST = lines([
  'state0=nokey', 'create=created ruu-probe', 'state1=key',
  'seal=asked 1', 'seal_word=sealed 42',
  'open=asked 2', 'open_word=opened 42', 'same=false', 'ready=1',
]);

const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-sealed}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.biokeyprobe-y==/base.apk" ;;
  "shell getprop "*) echo 34 ;;
  "shell dumpsys package "*) echo "requested permissions:" ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I")
    case "$mode" in
      sealed) printf '%s\\n' '${SEALED.replace(/\n/g, "' '")}' ;;
      nobio) printf '%s\\n' '${NO_BIOMETRIC.replace(/\n/g, "' '")}' ;;
      refused) printf '%s\\n' '${REFUSED.replace(/\n/g, "' '")}' ;;
      lost) printf '%s\\n' '${LOST.replace(/\n/g, "' '")}' ;;
      nowrapper) printf '%s\\n' '${NO_WRAPPER.replace(/\n/g, "' '")}' ;;
      silent) : ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-bio-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-biokey.sh')], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_MODE: mode,
      RUU_DEVICE_PACKAGE: 'dev.ruu.biokeyprobe', RUU_DEVICE_OUT: join(d, 'evidence'), RUU_WAIT_S: '2', ...extraEnv },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('a wrapper that cannot serve biokey is named as a stale wrapper, not as a keystore answer', () => {
  const r = run('nowrapper');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: the wrapper cannot serve biokey at all \(ERR channel::no_dir GFX_DIR is not set: not running inside the Android wrapper\): the channel directory or the service is missing, so this is a stale wrapper and not an answer about the keystore/);
});

test('a key created, sealed, opened and compared is a pass', () => {
  const r = run('sealed');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: the keystore created the key/);
  assert.match(r.stdout, /PASS: the prompt sealed the file \(sealed 42\)/);
  assert.match(r.stdout, /PASS: the opened file is the plaintext, byte for byte/);
});

test('a platform with nothing enrolled is reported as the answer, not as a failure', () => {
  const r = run('nobio');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /the platform says there is no usable biometric \(unavailable\)/);
  assert.match(r.stdout, /the prompt answered "unavailable"/);
  assert.doesNotMatch(r.stdout, /FAIL/, r.stdout);
});

test('a keystore that refuses the key is a FAIL and the message is printed', () => {
  const r = run('refused');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: the keystore refused the key/);
  assert.match(r.stdout, /USE_BIOMETRIC/);
});

test('a round trip that loses the contents is a FAIL', () => {
  const r = run('lost');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: the opened file does not match the plaintext/);
});

test('a silent device is UNPROVEN', () => {
  const r = run('silent');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN the program never printed ready=/);
});

test('a run pointed at another example skips', () => {
  const r = run('sealed', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.biokeyprobe/);
});
