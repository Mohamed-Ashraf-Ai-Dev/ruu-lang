// tools/device-tests-loc-watch.sh against a stand-in adb. What is under test is the SCRIPT: that it
// passes a device where the watch delivers the fixes that were pushed, and that it fails when the
// coordinates that come back are not the ones it sent - which is the only failure that separates a
// live listener from a file that never changes.
//
// The stand-in speaks the lines examples/loc-watch-probe/main.ruu prints, PREFIXED the way adb
// logcat writes them ("MM-DD hh:mm:ss.mmm  pid  tid I ruu :") - an unprefixed fixture is what let the
// keyboard suite anchor its matches on ^key= and read nothing on a real device.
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

// Cairo then Alexandria, the two the suite pushes (geo fix takes lon then lat).
const GOOD = lines([
  'perm=ok',
  'watch=watching gps,network',
  'fix=1 30.044400 31.235700 0 0 gps',
  'fix=2 31.200100 29.918700 0 0 gps',
  'fixes=2',
  'stop=2',
]);

const WRONG = lines([
  'perm=ok',
  'watch=watching gps,network',
  'fix=1 30.044400 31.235700 0 0 gps',
  'fix=2 30.044400 31.235700 0 0 gps',
  'fixes=2',
  'stop=2',
]);

const NONE = lines(['perm=ok', 'watch=watching gps,network', 'fixes=0', 'stop=0']);

const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-good}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.locwatchprobe-y==/base.apk" ;;
  "shell getprop "*) echo 34 ;;
  "emu geo fix "*) : ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I")
    case "$mode" in
      good) printf '%s\\n' '${GOOD.replace(/\n/g, "' '")}' ;;
      wrong) printf '%s\\n' '${WRONG.replace(/\n/g, "' '")}' ;;
      none) printf '%s\\n' '${NONE.replace(/\n/g, "' '")}' ;;
      silent) : ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-loc-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-loc-watch.sh')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_MODE: mode,
      RUU_DEVICE_PACKAGE: 'dev.ruu.locwatchprobe',
      RUU_DEVICE_OUT: join(d, 'evidence'),
      RUU_WAIT_S: '2',
      ...extraEnv,
    },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('a watch that delivers the pushed fixes passes, five assertions', () => {
  const r = run('good');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: loc_watch started \(watching gps,network\)/);
  assert.match(r.stdout, /PASS: the program read two fixes from the watch/);
  assert.match(r.stdout, /PASS: fix 2 carries the coordinates that were pushed \(31\.200100, 29\.918700\)/);
  assert.match(r.stdout, /== 5 assertions, 0 failed, 0 skipped, 0 unproven/);
});

test('a second fix that repeats the first is a FAIL: the listener delivered something other than what was sent', () => {
  const r = run('wrong');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: fix 2 is at 30\.044400,31\.235700 where the push was 31\.2001,29\.9187/);
  assert.match(r.stdout, /== 5 assertions, 1 failed, 0 skipped, 0 unproven/);
});

test('a watch that delivers nothing is a FAIL with the count, not a pass', () => {
  const r = run('none');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: the program read '0' fixes where two were pushed/);
});

test('a silent device is UNPROVEN and exits non-zero', () => {
  const r = run('silent');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN the program never printed watch=/);
});

test('a run pointed at another example skips instead of asserting about a program it did not drive', () => {
  const r = run('good', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.locwatchprobe/);
});
