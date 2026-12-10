// The network program as it ships: a real APK, built by the real CLI, carrying the permissions its
// own source asks for and the same prebuilt wrapper dex as every other app.
//
// Two failures are silent on a device and invisible at build time: a socket without INTERNET is a
// SecurityException at the first call, and a hold without the foreground service starts nothing and
// is killed with the screen off. The scan that decides them is tested in
// android_manifest_network.test.js; this file checks that the decision reaches the bytes of the APK,
// and that a program which does not ask for the network carries neither the permission nor a
// different dex.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const skip = ZIG ? {} : { skip: 'needs a zig toolchain to build the native library' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-net-apk-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A program that uses the primitive the way a chat client would: one HTTPS request, then a hold so
// the connection survives the screen going off.
const NET_PROGRAM = `import android;

fn main() {
  match android::https("GET", "https://example.com/", "", "") {
    Ok(r) => { print(to_string(r.status) + " " + to_string(string::char_len(r.body))); }
    Err(e) => { print(core::error_code(e)); }
  }
  match android::net_hold("chat", "connected") {
    Ok(ok) => { print("held"); }
    Err(e) => { print(core::error_code(e)); }
  }
}
`;
const PLAIN = 'fn main() { print("hi"); }\n';

function build(name, source, pkg) {
  const src = join(dir, `${name}.ruu`);
  writeFileSync(src, source);
  const out = join(dir, name);
  const r = spawnSync(process.execPath, [
    join(root, 'bin/ruu.js'), 'build', 'android', src,
    `--out=${out}`, `--package=${pkg}`, '--version-code=1',
  ], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 180000 });
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-800));
  return join(out, `${pkg}-debug.apk`);
}

const entry = (apk, name) => spawnSync('unzip', ['-p', apk, name], { maxBuffer: 64 << 20 }).stdout;

test('a program that reaches the network ships INTERNET and the foreground service', skip, () => {
  const apk = build('net', NET_PROGRAM, 'dev.ruu.netapk1');
  const manifest = entry(apk, 'AndroidManifest.xml').toString('latin1');
  assert.ok(manifest.includes('android.permission.INTERNET'), 'INTERNET is in the built manifest');
  // The hold: both permissions the dataSync type needs from API 34, and the service that holds it.
  assert.ok(manifest.includes('android.permission.FOREGROUND_SERVICE'), 'FOREGROUND_SERVICE');
  assert.ok(manifest.includes('android.permission.FOREGROUND_SERVICE_DATA_SYNC'), 'the dataSync permission');
  // The hold takes a partial wake lock and acquire() without this throws SecurityException, which a
  // device run showed as "hold lock-failed java.lang.SecurityException" on an APK built without it.
  assert.ok(manifest.includes('android.permission.WAKE_LOCK'), 'WAKE_LOCK, which the hold wake lock needs');
  assert.ok(manifest.includes('dev.ruu.app0.WorkService'), 'the wrapper foreground service is declared');
});

test('a program that does not reach the network asks for nothing and carries the same dex', skip, () => {
  const plain = build('plain', PLAIN, 'dev.ruu.netapk2');
  const net = build('net', NET_PROGRAM, 'dev.ruu.netapk1');
  const plainManifest = entry(plain, 'AndroidManifest.xml').toString('latin1');
  assert.equal(plainManifest.includes('android.permission.INTERNET'), false, 'no INTERNET');
  assert.equal(plainManifest.includes('FOREGROUND_SERVICE'), false, 'no foreground service permission');
  assert.equal(plainManifest.includes('dev.ruu.app0.WorkService'), false, 'no service element');

  // The wrapper dex is fixed: the same bytes in an app that never touches the network and one that
  // does, and the same bytes as the dex the build ships. That is the "no per-app change" claim.
  const shipped = readFileSync(join(root, 'compiler/backend/apk/wrapper/classes.dex'));
  const fromPlain = entry(plain, 'classes.dex');
  const fromNet = entry(net, 'classes.dex');
  assert.ok(shipped.length > 1000, 'the shipped dex is there');
  assert.ok(fromPlain.equals(shipped), 'the plain app carries the shipped dex byte for byte');
  assert.ok(fromNet.equals(shipped), 'the network app carries the same dex, not a per-app rebuild');
});
