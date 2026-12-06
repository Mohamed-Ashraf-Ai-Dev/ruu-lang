// `ruu build android main.ruu` reads the ruu.json that sits beside main.ruu (package, name,
// permissions, version, orientation ...), as a zip project does. A flag overrides it, a bad
// file is an error and never silently ignored, and "modules" stays the compiler's own business.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-beside-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const skip = ZIG ? {} : { skip: 'needs a zig toolchain' };

writeFileSync(join(dir, 'main.ruu'), 'fn main() { print("hi"); }\n');
const manifest = { name: 'Beside', version: '1.0.0', entry: 'main.ruu', package: 'dev.ruu.bsd1', versionCode: 7, permissions: ['android.permission.CAMERA'], modules: [], type: 'debug-apk' };
function build(extra, out) {
  const r = spawnSync(process.execPath, [ruu, 'build', 'android', join(dir, 'main.ruu'), `--out=${join(dir, out)}`, ...extra],
    { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 180000 });
  return r;
}
const manifestBytes = (apk) => spawnSync('unzip', ['-p', apk, 'AndroidManifest.xml'], { maxBuffer: 64 << 20 }).stdout;

test('the ruu.json beside main.ruu names the package and grants its permissions', skip, () => {
  writeFileSync(join(dir, 'ruu.json'), JSON.stringify(manifest));
  const r = build([], 'a');
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-600));
  assert.match(r.stdout, /using .*ruu\.json beside main\.ruu/);
  const m = manifestBytes(join(dir, 'a', 'dev.ruu.bsd1-debug.apk'));
  assert.ok(m.includes(Buffer.from('dev.ruu.bsd1', 'latin1')));
  assert.ok(m.includes(Buffer.from('android.permission.CAMERA', 'latin1')), 'the permission in ruu.json must reach the manifest');
});

test('a command-line flag wins over the ruu.json beside the entry', skip, () => {
  writeFileSync(join(dir, 'ruu.json'), JSON.stringify(manifest));
  const r = build(['--package=dev.ruu.bsd2'], 'b');
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-600));
  assert.ok(manifestBytes(join(dir, 'b', 'dev.ruu.bsd2-debug.apk')).includes(Buffer.from('dev.ruu.bsd2', 'latin1')));
});

test('an invalid ruu.json beside the entry is an error, not ignored', skip, () => {
  writeFileSync(join(dir, 'ruu.json'), JSON.stringify({ ...manifest, packge: 'typo' }));
  const r = build([], 'c');
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /unknown field "packge"/);
});

test('full bleed asked for in the ruu.json beside the entry reaches the APK', skip, () => {
  // --full-bleed was the only way to ask, so a project that carries its own config lost full bleed
  // whenever it was built without the flag.
  writeFileSync(join(dir, 'ruu.json'), JSON.stringify({ ...manifest, fullBleed: true }));
  const r = build([], 'f');
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-600));
  const apk = join(dir, 'f', 'dev.ruu.bsd1-debug.apk');
  assert.ok(spawnSync('unzip', ['-l', apk], { encoding: 'utf8' }).stdout.includes('assets/ruu_fullbleed'), 'the APK carries the full-bleed marker');
});
