// tools/device-tests-video.sh against a stand-in adb. What is under test is the SCRIPT: that it
// passes a device where MediaPlayer prepared the file and reported its frame size, and that it FAILS
// when the file was not decoded - the case a wrapper-only round trip would call success.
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

const GOOD = lines(['write=ok', 'play=playing 160 120', 'state=playing', 'pause=true', 'resume=true', 'stop=true', 'end=stopped']);
const WRONG_DIMS = lines(['write=ok', 'play=playing 320 240', 'state=playing', 'pause=true', 'resume=true', 'stop=true', 'end=stopped']);
const NO_DECODE = lines(['write=ok', 'play=ERR channel::video could not prepare the source', 'state=ERR', 'pause=false', 'resume=false', 'stop=false', 'end=ERR']);

const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-good}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.videoprobe-y==/base.apk" ;;
  "shell getprop "*) echo 34 ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I")
    case "$mode" in
      dims) printf '%s\\n' '${WRONG_DIMS.replace(/\n/g, "' '")}' ;;
      nodecode) printf '%s\\n' '${NO_DECODE.replace(/\n/g, "' '")}' ;;
      silent) : ;;
      *) printf '%s\\n' '${GOOD.replace(/\n/g, "' '")}' ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-vd-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-video.sh')], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_MODE: mode,
      RUU_DEVICE_PACKAGE: 'dev.ruu.videoprobe', RUU_DEVICE_OUT: join(d, 'evidence'), RUU_WAIT_S: '2', ...extraEnv },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('a file MediaPlayer prepared at its own frame size passes, six assertions', () => {
  const r = run('good');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: MediaPlayer prepared the file and reported 160 120/);
  assert.match(r.stdout, /== 6 assertions, 0 failed, 0 skipped, 0 unproven/);
});

test('a frame size the file was not encoded at is a FAIL, not a pass with a different number', () => {
  const r = run('dims');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: MediaPlayer reported 'playing 320 240' where the file is 160 120/);
});

test('a source that never decoded is a FAIL naming the code', () => {
  const r = run('nodecode');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: video_play answered 'ERR channel::video could not prepare the source'/);
});

test('a silent device is UNPROVEN', () => {
  const r = run('silent');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN the program never printed end=/);
});

test('a run pointed at another example skips', () => {
  const r = run('good', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.videoprobe/);
});
