// tools/device-tests-fs-root.sh against a stand-in adb. What is under test is the SCRIPT: that it
// passes a device where a program's files land in the app's own storage, and that it fails the
// shape the row exists for - a filesystem root that is a path from the build machine - instead of
// printing PASS regardless.
//
// The stand-in speaks the lines examples/fs-root-probe/main.ruu prints. The good mode is a plausible
// device transcript; the bad mode is the historical defect (the build machine's directory baked in
// as the root), which no capture of a misbehaving device exists for and which is therefore composed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The device prefixes every logcat line, so the stand-in does too: a fixture with bare lines is
// what let the keyboard suite anchor its matches on ^key= and read nothing on a device.
const PREFIX = '12-17 16:02:11.123  1234  1234 I ruu     : ';
const GOOD = [
  'dir=/data/user/0/dev.ruu.fsrootprobe/files',
  'dir_is_app_dir=true',
  'write=ok',
  'readback=hello from the device',
  'relative=ERR fs::not_found',
  'relative_path=',
  'relative_readback=',
].join('\n');

const BAD = [
  'dir=/tmp/ruu-build/app',
  'dir_is_app_dir=false',
  'write=ok',
  'readback=hello from the device',
  'relative=ok',
  'relative_path=/tmp/ruu-build/app/fs_root_relative.txt',
  'relative_readback=relative',
].join('\n');

const STRAY = [
  'dir=/data/user/0/dev.ruu.fsrootprobe/files',
  'dir_is_app_dir=true',
  'write=ok',
  'readback=hello from the device',
  'relative=ok',
  'relative_path=/data/local/tmp/fs_root_relative.txt',
  'relative_readback=relative',
].join('\n');

const STUB = `#!/bin/sh
mode="\${FAKE_MODE:-good}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.fsrootprobe-y==/base.apk" ;;
  "shell getprop ro.build.version.sdk") echo 34 ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I")
    case "$mode" in
      good) printf '%s\\n' '${GOOD.split('\n').map((l) => PREFIX + l).join("' '")}' ;;
      badroot) printf '%s\\n' '${BAD.replace(/\n/g, "' '")}' ;;
      stray) printf '%s\\n' '${STRAY.split('\n').map((l) => PREFIX + l).join("' '")}' ;;
      silent) : ;;
    esac ;;
  *"cat files/fs_root_probe.txt"*) echo "hello from the device" ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-fsroot-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/device-tests-fs-root.sh')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_MODE: mode,
      RUU_DEVICE_PACKAGE: 'dev.ruu.fsrootprobe',
      RUU_DEVICE_OUT: join(d, 'evidence'),
      RUU_WAIT_S: '2',
      ...extraEnv,
    },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('a device whose filesystem root is the app directory passes, six assertions', () => {
  const r = run('good');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: the wrapper's directory is the app's own storage/);
  assert.match(r.stdout, /PASS: run-as reads the same file from outside the program/);
  assert.match(r.stdout, /PASS: a relative write fails loudly/);
  assert.match(r.stdout, /== 6 assertions, 0 failed, 0 skipped, 0 unproven/);
});

test('a filesystem root that is a build-machine path is a FAIL, which is the whole point of the row', () => {
  const r = run('badroot');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: the wrapper's directory is '\/tmp\/ruu-build\/app', which is not app storage/);
  assert.match(r.stdout, /== 6 assertions, 2 failed, 0 skipped, 0 unproven/);
});

test('a relative write that lands outside the app directory is a FAIL even when the root itself is right', () => {
  const r = run('stray');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: a relative write landed at '\/data\/local\/tmp\/fs_root_relative\.txt', which is outside the directory the wrapper reported/);
  assert.match(r.stdout, /== 6 assertions, 1 failed, 0 skipped, 0 unproven/);
});

test('a program that never printed its last line is UNPROVEN and exits non-zero', () => {
  const r = run('silent');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN the program never printed relative_readback=/);
  assert.match(r.stdout, /== 0 assertions, 0 failed, 0 skipped, 1 unproven/);
});

test('a run pointed at another example skips instead of asserting about a program it did not drive', () => {
  const r = run('good', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.fsrootprobe/);
});
