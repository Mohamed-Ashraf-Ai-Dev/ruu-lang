// tools/device-tests-img.sh against a stand-in adb. What is under test is the SCRIPT: that it
// passes a device where the encoder round-trips, and that it actually fails each way the encoder
// can be wrong, instead of printing PASS regardless. A suite whose assertions cannot fail is the
// defect it was written to catch.
//
// The stand-in speaks the wrapper's own log vocabulary - the lines examples/img-roundtrip/main.ruu
// prints - and nothing else. Its good mode is the transcript of a host run of that program
// (decoded=72x72 bytes=2983 mismatches=0 control_mismatches=3625 img-roundtrip PASS), so the
// values are observed rather than invented. The negative modes are composed, because no capture of
// a misbehaving encoder exists on a device.
//
// The real device run is the CI job; this proves the script would notice if the device misbehaved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The device prefixes every logcat line: "MM-DD hh:mm:ss.mmm  pid  tid I ruu :". The script parses
// the real shape, so the stand-in speaks it - an unprefixed fixture is what let the keyboard suite
// anchor its matches on ^key= and read nothing on a device (run 50045588227).
const PREFIX = '12-17 16:02:11.123  1234  1234 I ruu     : ';
const GOOD = [
  'decoded=72x72',
  'bytes=2983',
  'mismatches=0',
  'control_mismatches=3625',
  'img-roundtrip PASS',
].join('\n');

const STUB = `#!/bin/sh
# A stand-in adb: it answers the four things the img suite asks, and nothing else.
mode="\${FAKE_MODE:-good}"
case "$*" in
  "shell pm path "*) echo "package:/data/app/~~x==/dev.ruu.imgroundtrip-y==/base.apk" ;;
  "shell getprop ro.build.version.sdk") echo 34 ;;
  "shell getprop ro.product.cpu.abi") echo x86_64 ;;
  "logcat -c") : ;;
  "logcat -d -s ruu:I")
    case "$mode" in
      good) printf '%s\\n' '${GOOD.split('\n').map((l) => PREFIX + l).join("' '")}' ;;
      mismatch) printf '%s\\n' '${['decoded=72x72','bytes=2983','mismatches=3','control_mismatches=3625','img-roundtrip FAIL mismatches=3'].map((l) => PREFIX + l).join("' '")}' ;;
      zero-control) printf '%s\\n' '${['decoded=72x72','bytes=2983','mismatches=0','control_mismatches=0','img-roundtrip PASS'].map((l) => PREFIX + l).join("' '")}' ;;
      no-bytes) printf '%s\\n' '${['decoded=72x72','bytes=0','mismatches=0','control_mismatches=3625','img-roundtrip FAIL bytes=0'].map((l) => PREFIX + l).join("' '")}' ;;
      silent) : ;;
    esac ;;
  *) : ;;
esac
exit 0
`;

function run(mode, extraEnv = {}) {
  const d = mkdtempSync(join(tmpdir(), `ruu-img-${mode}-`));
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'adb'), STUB);
  chmodSync(join(bin, 'adb'), 0o755);
  const out = join(d, 'evidence');
  const r = spawnSync('bash', [join(root, 'tools/device-tests-img.sh')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      FAKE_MODE: mode,
      RUU_DEVICE_PACKAGE: 'dev.ruu.imgroundtrip',
      RUU_DEVICE_OUT: out,
      RUU_WAIT_S: '2',
      ...extraEnv,
    },
    encoding: 'utf8',
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', out };
}

test('a device where the encoder round-trips passes, and the summary says five assertions', () => {
  const r = run('good');
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /PASS: every pixel of the re-decode equals the first decode/);
  assert.match(r.stdout, /PASS: the control comparison of two different images found 3625 differences/);
  assert.match(r.stdout, /== 5 assertions, 0 failed, 0 skipped, 0 unproven/);
});

test('a round trip that changed pixels is a FAIL, not a pass with a different number', () => {
  const r = run('mismatch');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: mismatches='3': the round trip changed pixels/);
  assert.match(r.stdout, /FAIL: the program's own verdict is not PASS/);
  assert.match(r.stdout, /== 5 assertions, 2 failed, 0 skipped, 0 unproven/);
});

test('a control comparison that finds no differences fails: it means the pixel comparison cannot fail', () => {
  const r = run('zero-control');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: control_mismatches=0: two different images compared equal/);
});

test('an encoder that returns no bytes fails even with mismatches=0', () => {
  const r = run('no-bytes');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /FAIL: bytes=0: img::encode_png returned nothing/);
});

test('a program that never printed its verdict is UNPROVEN and exits non-zero, not a silent pass', () => {
  const r = run('silent');
  assert.notEqual(r.code, 0, r.stdout);
  assert.match(r.stdout, /UNPROVEN the program never printed img-roundtrip PASS or FAIL/);
  assert.match(r.stdout, /== 0 assertions, 0 failed, 0 skipped, 1 unproven/);
});

test('a run pointed at another example skips instead of asserting about a program it did not drive', () => {
  const r = run('good', { RUU_DEVICE_PACKAGE: 'dev.ruu.bridgedevice' });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /SKIP:? dev.ruu.bridgedevice is not dev.ruu.imgroundtrip/);
  assert.match(r.stdout, /== 0 assertions, 0 failed, 1 skipped, 0 unproven/);
});
