// tools/device-tests-sms.sh against a stand-in adb. What is under test is the SCRIPT: that a part
// count passes, that "this image has no telephony" is UNPROVEN rather than a pass or a failure, and
// that a protocol-level error is a FAIL.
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

const SENT = lines(['perm=granted', 'send=sent 1', 'inbox=0']);
const NOTELEPHONY = lines(['perm=granted', 'send=ERR channel::sms no_telephony this device has no telephony', 'inbox=0']);
const BROKEN = lines(['perm=granted', 'send=ERR channel::protocol unexpected sms reply', 'inbox=ERR channel::protocol']);

const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-sent}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.smsprobe-y==/base.apk" ;;
  "shell getprop "*) echo 34 ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I")
    case "$mode" in
      notelephony) printf '%s\\n' '${NOTELEPHONY.replace(/\n/g, "' '")}' ;;
      broken) printf '%s\\n' '${BROKEN.replace(/\n/g, "' '")}' ;;
      silent) : ;;
      *) printf '%s\\n' '${SENT.replace(/\n/g, "' '")}' ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-sms-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-sms.sh')], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_MODE: mode,
      RUU_DEVICE_PACKAGE: 'dev.ruu.smsprobe', RUU_DEVICE_OUT: join(d, 'evidence'), RUU_WAIT_S: '2', ...extraEnv },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('a manager that accepted the message passes with its part count', () => {
  const r = run('sent');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: SmsManager accepted the message and reported sent 1/);
  assert.match(r.stdout, /== 3 assertions, 0 failed, 0 skipped, 0 unproven/);
});

test('an image with no telephony is UNPROVEN with the platform reason, and exits non-zero', () => {
  const r = run('notelephony');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN this image has no telephony for SMS: ERR channel::sms no_telephony/);
});

test('a protocol-level error is a FAIL, not unproven', () => {
  const r = run('broken');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: sms_send answered 'ERR channel::protocol unexpected sms reply'/);
});

test('a silent device is UNPROVEN', () => {
  const r = run('silent');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN the program never printed inbox=/);
});

test('a run pointed at another example skips', () => {
  const r = run('sent', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.smsprobe/);
});
