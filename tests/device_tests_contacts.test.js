// tools/device-tests-contacts.sh against a stand-in adb. What is under test is the SCRIPT: that it
// passes when the program finds the contact the suite inserted, and FAILS when the program reports
// zero after an insert - the case where the query never reached the provider.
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

const GOOD = lines(['perm=granted', 'first=0', 'ready=1', 'row=ruu-probe|', 'found=1']);
const NONE = lines(['perm=granted', 'first=0', 'ready=1', 'found=0']);

const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-good}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.contactsprobe-y==/base.apk" ;;
  "shell getprop "*) echo 34 ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I")
    case "$mode" in
      none) printf '%s\\n' '${NONE.replace(/\n/g, "' '")}' ;;
      *) printf '%s\\n' '${GOOD.replace(/\n/g, "' '")}' ;;
    esac ;;
  *"content insert --uri content://com.android.contacts/raw_contacts"*)
    case "$mode" in
      no-provider) echo "Error: no provider" ; exit 1 ;;
      *) echo "Inserted new row" ;;
    esac ;;
  *"content query --uri content://com.android.contacts/raw_contacts"*)
    case "$mode" in
      no-provider) : ;;
      *) echo "Row: 0 _id=1" ;;
    esac ;;
  *"content insert --uri content://com.android.contacts/data"*) echo "Inserted new row" ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-ct-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-contacts.sh')], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_MODE: mode,
      RUU_DEVICE_PACKAGE: 'dev.ruu.contactsprobe', RUU_DEVICE_OUT: join(d, 'evidence'), RUU_WAIT_S: '2', ...extraEnv },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('a query that returns the row the suite inserted passes', () => {
  const r = run('good');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: the program found 1 contact\(s\) after the insert/);
  assert.match(r.stdout, /PASS: a returned row carries the name that was inserted \(ruu-probe\)/);
});

test('a program that finds nothing after an insert is a FAIL', () => {
  const r = run('none');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: the program found no contact after one named 'ruu-probe' was inserted/);
});

test('an image whose provider refuses the insert is UNPROVEN, not green', () => {
  const r = run('no-provider');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN the platform refused the insert/);
});

test('a run pointed at another example skips', () => {
  const r = run('good', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.contactsprobe/);
});
