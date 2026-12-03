import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { keygen, androidEmitPolicy, androidBuildArgs } from '../compiler/backend/apk/build_android.js';

// Regression tests for two device failures of `ruu build android`:
//  1. a cert whose validity wrapped to 1956 (2-digit UTCTime past 2049): Android said "package appears to be invalid";
//  2. an app that called os::env under the default capability policy and trapped before its first frame (black screen).
const dir = mkdtempSync(join(tmpdir(), 'ruu-android-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('debug/release certs have a sane validity window (notAfter after notBefore, valid now, GeneralizedTime past 2049)', () => {
  const out = join(dir, 'ks.json');
  keygen({ out, alias: 'debug', cn: 'Ruu Debug' });
  const ks = JSON.parse(readFileSync(out, 'utf8'));
  const der = Buffer.from(ks.keys.debug.cert_b64, 'base64');
  const c = new X509Certificate(der);
  const from = new Date(c.validFrom), to = new Date(c.validTo), now = new Date();
  assert.ok(to > from, `notAfter ${c.validTo} must be after notBefore ${c.validFrom}`);
  assert.ok(from <= now && now < to, 'cert must be valid now');
  assert.ok(to.getUTCFullYear() >= 2050 ? der.includes(Buffer.from([0x18, 0x0f])) : true, 'years >= 2050 must be GeneralizedTime');
  assert.equal(c.serialNumber.replace(/^0+/, ''), '1');
});

test('the Android build policy grants os::env/os::args and open fs', () => {
  const p = androidEmitPolicy([]);
  assert.ok(p.caps.includes('env') && p.caps.includes('args'));
  assert.equal(p.fsOpen, true);
  assert.equal(p.androidGfx, true);
});

const zig = process.env.RUU_ZIG;
const shim = process.env.RUU_SHIMENV; // host libshimenv.a (ruu_gfx_* on a host framebuffer)
test('first frame is reached under the Android default policy (no os::denied trap)', { skip: !zig || !shim || !existsSync(shim) ? 'set RUU_ZIG and RUU_SHIMENV=/path/libshimenv.a' : false }, () => {
  const app = join(dir, 'app.ruu');
  writeFileSync(app, `extern "C" fn ruu_gfx_ready() -> int64;
extern "C" fn ruu_gfx_clear(r: int64, g: int64, b: int64);
extern "C" fn ruu_gfx_swap() -> int64;
fn main() {
  let dir = os::env("GFX_DIR") ?? "/nonexistent";
  var n = 0;
  while unsafe { ruu_gfx_ready() } == 0 && n < 100 { n += 1; }
  unsafe { ruu_gfx_clear(10, 20, 30); }
  unsafe { ruu_gfx_swap(); }
  match fs::write_text(dir + "/resp.txt", "stage=live") { Ok(_) => { } Err(e) => { print("write failed"); } }
}
`);
  const pol = androidEmitPolicy([]);
  const out = join(dir, 'host');
  const b = spawnSync('node', ['bin/ruu.js', 'build', app, '--backend=llvm', '--android-gfx', `--link=${shim}`, `--cap=${pol.caps.join(',')}`, '--fs-open', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, GFX_DIR: dir }, timeout: 20000 });
  assert.ok(!/denied/.test((r.stderr ?? '') + (r.stdout ?? '')), `capability trap on first frame: ${r.stderr}`);
  assert.equal(readFileSync(join(dir, 'resp.txt'), 'utf8'), 'stage=live');
});

// A net:: program without Android's INTERNET permission builds an APK that fails every socket
// call on the phone, so the build refuses it instead and names the flag.
test('android build refuses --net-allow without the INTERNET permission', () => {
  assert.throws(
    () => androidBuildArgs({ appFile: 'a.ruu', netAllow: ['example.com'], permissions: [] }),
    /INTERNET/,
  );
  const ok = androidBuildArgs({ appFile: 'a.ruu', netAllow: ['example.com'], permissions: ['android.permission.INTERNET'] });
  assert.deepEqual(ok.netAllow, ['example.com']);
  // a program with no net:: needs no permission
  const plain = androidBuildArgs({ appFile: 'a.ruu' });
  assert.deepEqual(plain.permissions, []);
});

// A device run failed at load time with: cannot locate symbol "dlopen" referenced by
// libprogram.so. bionic keeps dlopen/dlsym/dlclose/dlerror in libdl.so, so the library must
// carry a DT_NEEDED entry for libdl.so; without it the app dies before its first frame and
// nothing at install time says why. The same class of bug is any undefined symbol whose
// providing library is missing from DT_NEEDED, so this checks every undefined symbol against
// the bionic library that provides it.
test('every undefined symbol in libprogram.so has its bionic provider in DT_NEEDED', { skip: !zig || !shim || !existsSync(shim) ? 'set RUU_ZIG and RUU_SHIMENV=/path/libshimenv.a' : false }, () => {
  const app = join(dir, 'libs.ruu');
  writeFileSync(app, `extern "C" fn ruu_gfx_ready() -> int64;
extern "C" fn ruu_gfx_clear(r: int64, g: int64, b: int64);
extern "C" fn ruu_gfx_swap() -> int64;
fn main() {
  var n = 0;
  while unsafe { ruu_gfx_ready() } == 0 && n < 100 { n += 1; }
  unsafe { ruu_gfx_clear(1, 2, 3); }
  unsafe { ruu_gfx_swap(); }
}
`);
  const pol = androidEmitPolicy([]);
  const out = join(dir, 'libs-apk');
  const b = spawnSync('node', ['bin/ruu.js', 'build', 'android', app, '--package=dev.ruu.libs', '--type=debug-apk', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const apk = join(out, 'dev.ruu.libs-debug.apk');
  assert.ok(existsSync(apk), 'apk was built');
  // pull the .so out of the APK with unzip (entries are stored, so this is a plain copy)
  const so = join(dir, 'libprogram.so');
  const uz = spawnSync('unzip', ['-p', apk, 'lib/arm64-v8a/libprogram.so'], { maxBuffer: 64 << 20 });
  assert.equal(uz.status, 0, 'unzip extracted the library');
  writeFileSync(so, uz.stdout);
  const d = spawnSync('readelf', ['-dW', so], { encoding: 'utf8' });
  assert.equal(d.status, 0, 'readelf -d works');
  const needed = [...d.stdout.matchAll(/\(NEEDED\).*\[(lib[\w.]+)\]/g)].map((m) => m[1]);
  const s = spawnSync('readelf', ['--dyn-syms', '-W', so], { encoding: 'utf8' });
  const undef = [...s.stdout.matchAll(/^\s+\d+:.*\sUND\s+(\S+)$/gm)].map((m) => m[1].split('@')[0]);
  assert.ok(undef.length > 0, 'library has undefined symbols');
  // With an NDK present, check against the real bionic export tables: that is the device's
  // contract, so a symbol bionic does not export fails here instead of at load time on the
  // phone. The stubs we generate ourselves cannot catch that (an empty stub defines nothing,
  // yet the link still succeeds), which is how atexit and dlopen reached a device.
  const ndk = process.env.RUU_NDK;
  const api = process.env.RUU_NDK_API || '24';
  const ndkDir = ndk ? join(ndk, 'toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/aarch64-linux-android', api) : null;
  if (ndkDir && existsSync(join(ndkDir, 'libc.so'))) {
    const exported = new Set();
    for (const lib of ['c', 'm', 'log', 'dl', 'android', 'EGL', 'GLESv2']) {
      const r = spawnSync('readelf', ['--dyn-syms', '-W', join(ndkDir, `lib${lib}.so`)], { encoding: 'utf8' });
      for (const m of r.stdout.matchAll(/^\s+\d+:.*?\s(?!UND)\S+\s+\S+\s+\S+\s+\S+\s+(\S+)$/gm)) exported.add(m[1].split('@')[0]);
      for (const m of r.stdout.matchAll(/^\s+\d+:.*?\s(?!UND)\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+(\S+)$/gm)) exported.add(m[1].split('@')[0]);
    }
    assert.ok(exported.size > 500, `read the bionic export table (${exported.size} symbols)`);
    const missing = [...new Set(undef.map((x) => x.split('@')[0]).filter((x) => !exported.has(x)))];
    assert.deepEqual(missing, [], `symbols bionic (API ${api}) does not export: ${missing.join(', ')}`);
  } else {
    const provider = (sym) => {
      if (/^(dlopen|dlclose|dlsym|dlerror|dladdr)$/.test(sym)) return 'libdl.so';
      if (/^egl/.test(sym)) return 'libEGL.so';
      if (/^gl[A-Z]/.test(sym)) return 'libGLESv2.so';
      if (/^ANativeWindow_/.test(sym)) return 'libandroid.so';
      if (/^__android_log_/.test(sym)) return 'liblog.so';
      if (/^(fmod|fmodf|hypotf|sin|cos|tan|sqrt|pow|floor|ceil|exp|log)$/.test(sym)) return 'libm.so';
      return 'libc.so';
    };
    const missing = [...new Set(undef.filter((sym) => !needed.includes(provider(sym))))].map((sym) => `${sym} needs ${provider(sym)}`);
    assert.deepEqual(missing, [], `DT_NEEDED ${needed.join(',')} does not cover: ${missing.join('; ')}`);
  }
  assert.ok(needed.includes('libdl.so'), 'libdl.so is in DT_NEEDED');
});
