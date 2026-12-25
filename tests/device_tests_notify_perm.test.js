// tools/device-tests-notify-perm.sh against a stand-in adb. What is under test is the SCRIPT: that an
// answer which follows the system setting passes, that the old defect - the same answer whatever the
// setting says - fails by name, and that a run pointed at another package skips.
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

// The stub keeps the appops state in a file, so the second run answers differently from the first -
// which is the behaviour the row exists to require.
const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-follows}"
state="\${FAKE_ADB_STATE:-/tmp}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.notifypermprobe-y==/base.apk" ;;
  "shell getprop "*) echo 30 ;;
  "logcat -c") : ;;
  *"appops set "*)
    case "$*" in
      *" allow") echo allow > "$state/op" ;;
      *" deny") echo deny > "$state/op" ;;
    esac ;;
  "logcat -d -s ruu:I")
    op=$(cat "$state/op" 2>/dev/null || echo allow)
    case "$mode" in
      follows) if [ "$op" = allow ]; then printf '%s\\n' '${lines(['granted=true', 'state=granted', 'ready=1']).replace(/\n/g, "' '")}'; else printf '%s\\n' '${lines(['granted=false', 'state=denied', 'ready=1']).replace(/\n/g, "' '")}'; fi ;;
      always-denied) printf '%s\\n' '${lines(['granted=false', 'state=denied', 'ready=1']).replace(/\n/g, "' '")}' ;;
      disagrees) if [ "$op" = allow ]; then printf '%s\\n' '${lines(['granted=true', 'state=denied', 'ready=1']).replace(/\n/g, "' '")}'; else printf '%s\\n' '${lines(['granted=false', 'state=denied', 'ready=1']).replace(/\n/g, "' '")}'; fi ;;
      silent) : ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-np-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-notify-perm.sh')], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_MODE: mode, FAKE_ADB_STATE: d,
      RUU_DEVICE_PACKAGE: 'dev.ruu.notifypermprobe', RUU_DEVICE_OUT: join(d, 'evidence'), RUU_WAIT_S: '2', ...extraEnv },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('an answer that follows the system setting passes, and the change is asserted', () => {
  const r = run('follows');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: with notifications allowed the wrapper answers granted/);
  assert.match(r.stdout, /PASS: with notifications denied the wrapper answers denied/);
  assert.match(r.stdout, /PASS: the answer changed when the setting changed \(true -> false\)/);
});

test('the old defect - the same answer whatever the setting says - fails by name', () => {
  const r = run('always-denied');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: with notifications allowed the wrapper still answers denied/);
  assert.match(r.stdout, /FAIL: the answer did not change when the setting did/);
});

test('the second path disagreeing is reported, not failed', () => {
  const r = run('disagrees');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /NOTE: perm_state says 'denied' while perm_granted says 'true'/);
  assert.doesNotMatch(r.stdout, /FAIL/, r.stdout);
});

test('a silent device is UNPROVEN, not green', () => {
  const r = run('silent');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN no granted= line came back/);
});

test('a run pointed at another example skips', () => {
  const r = run('follows', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.notifypermprobe/);
});
