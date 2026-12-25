// tools/device-tests-tts.sh against a stand-in adb. What is under test is the SCRIPT: that an engine
// that accepted the text passes, that an image with no engine is UNPROVEN with that reason, and that
// a protocol error is a FAIL.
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

const SPOKE = lines(['state_before=ready', 'speak=spoken 1', 'state_after=ready', 'stop=true']);
const NOENGINE = lines(['state_before=unavailable', 'speak=ERR channel::tts no_engine nothing is installed', 'state_after=unavailable', 'stop=ERR channel::tts no_engine']);
const BROKEN = lines(['state_before=ready', 'speak=ERR channel::protocol unexpected tts reply', 'state_after=ready', 'stop=true']);

const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-spoke}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.ttsprobe-y==/base.apk" ;;
  "shell getprop "*) echo 34 ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I")
    case "$mode" in
      noengine) printf '%s\\n' '${NOENGINE.replace(/\n/g, "' '")}' ;;
      broken) printf '%s\\n' '${BROKEN.replace(/\n/g, "' '")}' ;;
      silent) : ;;
      *) printf '%s\\n' '${SPOKE.replace(/\n/g, "' '")}' ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-tts-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-tts.sh')], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_MODE: mode,
      RUU_DEVICE_PACKAGE: 'dev.ruu.ttsprobe', RUU_DEVICE_OUT: join(d, 'evidence'), RUU_WAIT_S: '2', ...extraEnv },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('an engine that accepted the text passes', () => {
  const r = run('spoke');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: the engine accepted the text and reported spoken 1/);
  assert.match(r.stdout, /PASS: speak_stop answered true/);
});

test('an image with no engine is UNPROVEN with the reason, and exits non-zero', () => {
  const r = run('noengine');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN the platform reports no speech engine/);
  assert.match(r.stdout, /UNPROVEN this image has no speech engine: ERR channel::tts no_engine/);
});

test('a protocol-level error is a FAIL', () => {
  const r = run('broken');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: speak answered 'ERR channel::protocol unexpected tts reply'/);
});

test('a silent device is UNPROVEN', () => {
  const r = run('silent');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN the program never printed stop=/);
});

test('a run pointed at another example skips', () => {
  const r = run('spoke', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.ttsprobe/);
});
