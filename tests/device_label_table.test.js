// The label-table device script's own logic, on a fake adb. Nothing here touches an emulator: the
// point is that the parsing, the cold-start arithmetic and the two failure modes are decided by
// the script and not by whoever reads the log afterwards.
//
// What this pins down, and why each one is worth a test:
//   - the cold-start number is the difference between the platform's "Start proc" and "Displayed"
//     timestamps (300 ms in the fixture), not the script's stopwatch and not a number the app
//     reports about itself;
//   - a build that draws but prints no LABEL lines exits 1 and says FAIL: the probe is ours, so a
//     missing label table is a failure of the run and not a property of somebody else's build;
//   - a build that never draws exits 1 and says FAIL;
//   - the package is worked out from the install itself when it is not passed, because the lane
//     that builds the APK is not the lane that runs it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = new URL('../tools/device-label-table.sh', import.meta.url).pathname;

const FAKE = `#!/bin/bash
state="\${FAKE_STATE:?}"
mode="\${FAKE_MODE:-ok}"
case "$*" in
  "version") echo "Android Debug Bridge version 1.0.41"; exit 0 ;;
  "shell getprop ro.build.version.sdk") echo 34; exit 0 ;;
  "shell getprop ro.product.cpu.abilist") echo "x86_64,arm64-v8a"; exit 0 ;;
  "shell pm list packages -3")
    echo "package:com.android.other"
    if [ -f "$state/installed" ]; then echo "package:dev.ruu.diag"; fi
    exit 0 ;;
  install*)
    touch "$state/installed"
    echo "Performing Streamed Install"
    echo "Success"
    exit 0 ;;
  "shell cmd package resolve-activity --brief dev.ruu.diag")
    echo "priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=true"
    echo "dev.ruu.diag/dev.ruu.app0.MainActivity"
    exit 0 ;;
  "shell am force-stop dev.ruu.diag") exit 0 ;;
  "logcat -c") : > "$state/logcat"; exit 0 ;;
  "shell am start -W -n dev.ruu.diag/dev.ruu.app0.MainActivity")
    echo "Starting: Intent { cmp=dev.ruu.diag/dev.ruu.app0.MainActivity }"
    echo "Status: ok"
    echo "LaunchState: COLD"
    echo "TotalTime: 1234"
    echo "WaitTime: 1300"
    if [ "$mode" != noframe ]; then
      {
        echo "1765000000.000  1000  1000 I ActivityManager: Start proc 4242:dev.ruu.diag/u0a123 for activity dev.ruu.diag/.MainActivity"
        echo "1765000000.300  1000  1000 I ActivityTaskManager: Displayed dev.ruu.diag/dev.ruu.app0.MainActivity: +290ms"
        echo "1765000000.310  4242  4250 I ruu     : boot=1"
        if [ "$mode" != nolabels ]; then
          echo "1765000000.320  4242  4250 I ruu     : LABEL title 12 18 240"
          echo "1765000000.330  4242  4250 I ruu     : LABEL body 14 18 900"
          echo "1765000000.340  4242  4250 I ruu     : LABEL footer 11 16 60"
        fi
      } > "$state/logcat"
    fi
    exit 0 ;;
  "logcat -d -v epoch") cat "$state/logcat" 2>/dev/null; exit 0 ;;
  "exec-out screencap -p") printf 'PNGDATA'; exit 0 ;;
esac
echo "fake adb: unhandled: $*" >&2
exit 9
`;

function run(mode) {
  const dir = mkdtempSync(join(tmpdir(), 'label-fake-'));
  const adb = join(dir, 'adb');
  writeFileSync(adb, FAKE);
  chmodSync(adb, 0o755);
  const apk = join(dir, 'diag.apk');
  writeFileSync(apk, 'not a real apk');
  const out = join(dir, 'evidence');
  const r = spawnSync('bash', [script], {
    encoding: 'utf8',
    env: { ...process.env, ADB: adb, FAKE_STATE: dir, FAKE_MODE: mode,
      RUU_LABEL_APK: apk, RUU_WAIT_S: '1', RUU_DEVICE_OUT: out },
    timeout: 60000,
  });
  return { r, dir, out, text: `${r.stdout}${r.stderr}` };
}

test('a build that draws and prints its table: exit 0, the platform interval, the lines', () => {
  const { r, out, text } = run('ok');
  assert.equal(r.status, 0, text);
  const log = readFileSync(join(out, 'labels', 'log.txt'), 'utf8');
  const summary = readFileSync(join(out, 'labels', 'summary.txt'), 'utf8');
  assert.match(log, /package, from the install itself: dev\.ruu\.diag/, log);
  assert.match(log, /label lines: 3/, log);
  assert.match(log, /LABEL body 14 18 900/, log);
  assert.match(summary, /process start to first frame: 300 ms/, summary);
  assert.match(summary, /am start -W TotalTime: 1234 ms/, summary);
  assert.match(summary, /RESULT: measured, 3 label line\(s\)/, summary);
  assert.equal(readFileSync(join(out, 'labels', 'first-frame.png'), 'utf8'), 'PNGDATA');
  assert.match(readFileSync(join(out, 'labels', 'install.txt'), 'utf8'), /Success/);
});

test('a build that draws but prints no label lines fails, and says which', () => {
  const { r, out, text } = run('nolabels');
  assert.equal(r.status, 1, text);
  assert.match(text, /FAIL: .*printed no LABEL lines/, text);
  assert.match(readFileSync(join(out, 'labels', 'summary.txt'), 'utf8'), /RESULT: FAIL/);
});

test('a build that never draws a first frame fails, and says which', () => {
  const { r, out, text } = run('noframe');
  assert.equal(r.status, 1, text);
  assert.match(text, /FAIL: dev\.ruu\.diag never reached a first frame in 1s/, text);
  assert.ok(existsSync(join(out, 'labels', 'log.txt')));
});
