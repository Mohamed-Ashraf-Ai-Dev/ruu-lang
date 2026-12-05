import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { manifestOf } from './helpers/axml-read.mjs';

// A release APK shipped with android:debuggable="true": a debugger can attach to it and
// `adb shell run-as` can read its private data, and Play refuses it. A debug APK must stay
// debuggable, because run-as is the only way to read an app's own files off a CI emulator.
//
// This builds both types for real and reads the manifest back out of the signed APK, so it fails
// if the flag is ever dropped from the call, or if the two builds differ in any other way.

const dir = mkdtempSync(join(tmpdir(), 'ruu-dbg-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const zig = process.env.RUU_ZIG;
const skip = !zig || !existsSync(zig) ? 'set RUU_ZIG to the zig binary' : false;

const PROGRAM = `extern "C" fn ruu_gfx_ready() -> int64;
extern "C" fn ruu_gfx_clear(r: int64, g: int64, b: int64);
extern "C" fn ruu_gfx_swap() -> int64;
fn main() {
  var n = 0;
  while unsafe { ruu_gfx_ready() } == 0 && n < 10 { n += 1; }
  unsafe { ruu_gfx_clear(10, 20, 30); }
  unsafe { ruu_gfx_swap(); }
}
`;

// A release APK needs a key with a 'release' alias, and a machine that has never run the compiler
// has no keystore at all. So the test makes its own in the temp dir and passes it: the case must
// pass on a fresh CI runner, not only on a developer's machine that happens to hold a release key.
function releaseKeystore() {
  const ks = join(dir, 'release-keystore.json');
  const k = spawnSync(process.execPath, ['bin/ruu.js', 'keygen', `--out=${ks}`, '--alias=release', '--cn=Ruu Release Test'], { encoding: 'utf8' });
  assert.equal(k.status, 0, `keygen failed:\n${k.stdout}\n${k.stderr}`);
  assert.ok(existsSync(ks), 'keygen must write the keystore');
  return ks;
}

function build(type) {
  const app = join(dir, 'app.ruu');
  writeFileSync(app, PROGRAM);
  const out = join(dir, type);
  const args = ['bin/ruu.js', 'build', 'android', app,
    '--package=dev.ruu.dbg', '--name=Dbg', `--type=${type}`, `--out=${out}`];
  if (type !== 'debug-apk') args.push(`--keystore=${releaseKeystore()}`, '--key-alias=release');
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(r.status, 0, `${type} build failed:\n${r.stdout}\n${r.stderr}`);
  const apk = join(out, `dev.ruu.dbg-${type === 'debug-apk' ? 'debug' : 'release'}.apk`);
  assert.ok(existsSync(apk), `no APK at ${apk}:\n${r.stdout}`);
  return manifestOf(apk, readFileSync);
}

test('a release APK is not debuggable and a debug APK still is', { skip }, () => {
  const dbg = build('debug-apk');
  const rel = build('release-apk');
  const appOf = (els) => els.find((e) => e.name === 'application');
  const dApp = appOf(dbg), rApp = appOf(rel);
  assert.ok(dApp && rApp, 'both builds must have an application element');
  assert.ok(dApp.attrs.debuggable, 'a debug APK must carry android:debuggable so adb run-as works');
  assert.equal(dApp.attrs.debuggable.data, 0xffffffff, 'debuggable must be true in a debug APK');
  assert.ok(!rApp.attrs.debuggable || rApp.attrs.debuggable.data === 0,
    'a release APK must not be debuggable');
  // Nothing else may differ: same permissions, same receivers, same services, same activity.
  const names = (els, kind) => els.filter((e) => e.name === kind).map((e) => e.attrs.name?.raw).sort();
  assert.deepEqual(names(rel, 'uses-permission'), names(dbg, 'uses-permission'));
  assert.deepEqual(names(rel, 'receiver'), names(dbg, 'receiver'));
  assert.deepEqual(names(rel, 'service'), names(dbg, 'service'));
  assert.deepEqual(names(rel, 'activity'), names(dbg, 'activity'));
});

test('the debuggable flag follows the build type in the manifest spec', () => {
  const src = readFileSync(new URL('../compiler/backend/apk/build_android.js', import.meta.url), 'utf8');
  assert.match(src, /debuggable: type === 'debug-apk'/, 'the APK manifest call must pass debuggable from the build type');
});
