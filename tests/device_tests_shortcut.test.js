// tools/device-tests-shortcut.sh against a stand-in adb. What is under test is the SCRIPT: that it
// passes a device where the platform lists the shortcut while it is published and drops it after the
// remove, and that it FAILS when the platform does not list it - the case where the wrapper says it
// published something the system never took.
//
// The stand-in speaks the lines examples/shortcut-probe/main.ruu prints, PREFIXED the way adb logcat
// writes them, and answers `cmd shortcut get-shortcuts` from a state file so the two calls the suite
// makes (before and after the remove) can differ.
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

const GOOD = lines(['set=1', 'list=1 ruu-probe', 'ready=1', 'removed=1', 'after=0']);

const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-good}"
state="\${FAKE_ADB_STATE:-/tmp}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.shortcutprobe-y==/base.apk" ;;
  "shell getprop "*) echo 34 ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I") printf '%s\\n' '${GOOD.replace(/\n/g, "' '")}' ;;
  *"cmd shortcut get-shortcuts"*)
    # first call answers with the shortcut, second without - unless the mode says otherwise
    n=$(cat "$state/calls" 2>/dev/null || echo 0)
    n=$((n + 1))
    echo "$n" > "$state/calls"
    case "$mode" in
      # call 1 is the suite's "can this image answer" probe, call 2 is while the shortcut is
      # published, call 3 is after the remove
      good) if [ "$n" -eq 2 ]; then echo "ShortcutInfo {id=ruu-probe, packageName=dev.ruu.shortcutprobe}"; else echo "No shortcuts"; fi ;;
      never-listed) echo "No shortcuts" ;;
      # the remove did not reach ShortcutManager: the platform keeps listing it after call 2
      still-listed) if [ "$n" -ge 2 ]; then echo "ShortcutInfo {id=ruu-probe, packageName=dev.ruu.shortcutprobe}"; else echo "No shortcuts"; fi ;;
      no-cmd) echo "Unknown command: shortcut" ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-sc-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-shortcut.sh')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_MODE: mode,
      FAKE_ADB_STATE: d,
      RUU_DEVICE_PACKAGE: 'dev.ruu.shortcutprobe',
      RUU_DEVICE_OUT: join(d, 'evidence'),
      RUU_WAIT_S: '2',
      ...extraEnv,
    },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('a shortcut the platform lists and then drops passes, six assertions', () => {
  const r = run('good');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: shortcut_set published through the wrapper \(set=1\)/);
  assert.match(r.stdout, /PASS: the platform lists 'ruu-probe' for dev\.ruu\.shortcutprobe while it is published/);
  assert.match(r.stdout, /PASS: the platform no longer lists 'ruu-probe'/);
  assert.match(r.stdout, /== 6 assertions, 0 failed, 0 skipped, 0 unproven/);
});

test('a shortcut the wrapper published but the platform never listed is a FAIL - the wrapper saying so is not the capability', () => {
  const r = run('never-listed');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: the platform does not list 'ruu-probe' for dev\.ruu\.shortcutprobe while the wrapper says it is published/);
});

test('a shortcut the platform still lists after the remove is a FAIL', () => {
  const r = run('still-listed');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: the platform still lists 'ruu-probe' after the program removed it/);
});

test('an image whose cmd shortcut cannot answer is UNPROVEN with that reason, not green', () => {
  const r = run('no-cmd');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN this image cannot answer 'cmd shortcut get-shortcuts'/);
  assert.match(r.stdout, /== 0 assertions, 0 failed, 0 skipped, 1 unproven/);
});

test('a run pointed at another example skips instead of asserting about a program it did not drive', () => {
  const r = run('good', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.shortcutprobe/);
});
