// One APK, two ABIs. The device CI runs an x86_64 emulator, and an arm64-only APK installs there
// only when the system image ships Google's ARM translation layer; a google_atd image, which is far
// lighter and has no launcher to ANR, refuses it outright with INSTALL_FAILED_NO_MATCHING_ABIS
// (res=-113). So the APK carries lib/arm64-v8a/libprogram.so and lib/x86_64/libprogram.so, and this
// test reads the bytes out of the built APK instead of trusting that the build said so: the ELF
// header of each library, the manifest's extractNativeLibs attribute, and the arm64 library's
// presence are the things an installer reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ANDROID_ABIS } from '../compiler/backend/apk/build_android.js';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-abi-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// ELF e_machine values, from the spec: AArch64 is 183, x86-64 is 62. e_machine is a little-endian
// 16-bit field at offset 18 of an ELF64 header, so the bytes say which architecture the file is
// for without readelf, objdump or any tool the runner may not have.
const EM = { 'arm64-v8a': 183, x86_64: 62 };
const emachine = (b) => b.readUInt16LE(18);

test('arm64-v8a is still the first ABI (its library must keep the bytes it had before x86_64)', () => {
  assert.equal(ANDROID_ABIS[0].abi, 'arm64-v8a');
  assert.deepEqual(ANDROID_ABIS.map((a) => a.abi), ['arm64-v8a', 'x86_64']);
  assert.deepEqual(ANDROID_ABIS.map((a) => a.target), ['aarch64-linux-android', 'x86_64-linux-android']);
});

test('one debug APK carries a real native library for arm64-v8a and for x86_64', { skip: !ZIG && 'set RUU_ZIG' }, () => {
  const app = join(dir, 'abi.ruu');
  writeFileSync(app, 'fn main() {\n  print("abi probe");\n}\n');
  const out = join(dir, 'out');
  const b = spawnSync('node', [ruu, 'build', 'android', app, '--package=dev.ruu.abi', '--type=debug-apk', `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, (b.stdout ?? '') + (b.stderr ?? ''));
  const apk = join(out, 'dev.ruu.abi-debug.apk');
  assert.match(b.stdout, /native libraries for arm64-v8a, x86_64/, 'the build reports both ABIs');

  for (const { abi } of ANDROID_ABIS) {
    const entry = `lib/${abi}/libprogram.so`;
    const r = spawnSync('unzip', ['-p', apk, entry], { maxBuffer: 64 << 20 });
    assert.equal(r.status, 0, `${entry} is in the APK`);
    const so = r.stdout;
    assert.deepEqual([...so.subarray(0, 4)], [0x7f, 0x45, 0x4c, 0x46], `${entry} starts with the ELF magic`);
    assert.equal(so[4], 2, `${entry} is ELF64`);
    assert.equal(so.readUInt16LE(16), 3, `${entry} is a shared object (ET_DYN)`);
    assert.equal(emachine(so), EM[abi], `${entry} is machine ${EM[abi]} (${abi})`);
    // Android's loader refuses a library whose DT_NEEDED is missing, and bionic keeps dlopen in
    // libdl.so: every Android .so this toolchain builds must name libc.so and libdl.so.
    const dyn = so.toString('latin1');
    assert.ok(dyn.includes('libc.so') && dyn.includes('libdl.so'), `${entry} names libc.so and libdl.so in DT_NEEDED`);
  }

  // android:extractNativeLibs=true. Its attribute id is 0x010104ea; the installer reads it to decide
  // whether to unpack lib/<abi>/*.so into the app's lib directory. Without it a library can end up
  // never extracted and System.loadLibrary fails at run time with nothing said at install time.
  const m = spawnSync('unzip', ['-p', apk, 'AndroidManifest.xml'], { maxBuffer: 16 << 20 });
  assert.equal(m.status, 0, 'the APK carries AndroidManifest.xml');
  assert.ok(m.stdout.includes(Buffer.from([0xea, 0x04, 0x01, 0x01])), 'the manifest declares android:extractNativeLibs');
});
