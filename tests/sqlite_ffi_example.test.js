// examples/sqlite-ffi: a real program that binds a real library's own getters through
// extern "C", and the shape that used to corrupt the heap. The program declares
// sqlite3_libversion, sqlite3_sourceid, sqlite3_libversion_number and sqlite3_errstr, all of
// which return pointers SQLite owns, so all of them are `-> borrowed string`: Ruu copies the
// bytes and never frees the C pointer. Declared `-> string` (adopt and free) the same program
// dies in the allocator on its first print.
//
// Backends: the host run is the proof; the interpreter refuses extern "C" by name (a located
// trap), and the android case is a cross-build of the same program against the arm64 archive -
// a build, not a run, and it says so: there is no device or emulator on this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('../examples/sqlite-ffi/main.ruu', import.meta.url).pathname;
const vendorDir = new URL('../compiler/backend/vendor/sqlite/', import.meta.url).pathname;
const hostArchive = join(vendorDir, 'libsqlite-host.a');
const androidArchive = join(vendorDir, 'libsqlite-android.a');
const dir = mkdtempSync(join(tmpdir(), 'ruu-sqffi-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function ensureHostArchive() {
  const stale = !existsSync(hostArchive) || statSync(hostArchive).mtimeMs < statSync(join(vendorDir, 'sqlite3.c')).mtimeMs;
  if (!stale) return;
  const r = spawnSync('sh', [join(vendorDir, 'build.sh')], { env: { ...process.env, RUU_ZIG: ZIG, RUU_VENDOR_HOST_ONLY: '1' }, encoding: 'utf8', timeout: 900000 });
  assert.equal(r.status, 0, `build.sh failed: ${(r.stdout + r.stderr).slice(-600)}`);
}

test('sqlite-ffi: a borrowed getter returns the engine identity and 100k calls stay intact', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  ensureHostArchive();
  const out = join(dir, 'host');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', `--link=${hostArchive}`, `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 180000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.match(lines[0], /^sqlite version \d+\.\d+\.\d+$/, r.stdout);
  assert.match(lines[1], /^sqlite source id \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [0-9a-f]{40,}$/, r.stdout);
  assert.match(lines[2], /^sqlite version number \d{7}$/, r.stdout);
  assert.equal(lines[3], 'errstr(0) = not an error');
  assert.equal(lines[4], 'errstr(26) = file is not a database');
  assert.equal(lines[5], '100000 borrowed calls, 100000 identical');
  assert.equal(lines[6], 'ok');
});

test('sqlite-ffi: the interpreter refuses extern "C" by name instead of pretending', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8', timeout: 60000, env: { ...process.env, RUU_ZIG: ZIG ?? '' } });
  assert.match(r.stdout + r.stderr, /runtime error \[extern\] extern "C" functions need the native llvm backend/);
});

// The android archive is built here rather than skipped: a case that skips on a tree that has
// not built it yet is coverage that only exists on a machine that already did. This also walks
// the documented `build.sh <name> <triple>` form for an android triple, which is the form that
// used to fail on the first #include <stdio.h> because it passed neither -ffreestanding nor the
// hand-written bionic declarations in shim/.
function ensureAndroidArchive() {
  if (existsSync(androidArchive)) return;
  const r = spawnSync('sh', [join(vendorDir, 'build.sh'), 'android', 'aarch64-linux-android'], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 900000 });
  assert.equal(r.status, 0, `build.sh android failed: ${(r.stdout + r.stderr).slice(-600)}`);
  assert.ok(existsSync(androidArchive), 'build.sh did not write libsqlite-android.a');
}

test('sqlite-ffi: android arm64 cross-build links the arm64 archive (a build, not a run)', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  ensureAndroidArchive();
  const out = join(dir, 'and');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', '--target=aarch64-linux-android', `--link=${androidArchive}`, `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 240000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  assert.ok(existsSync(join(out, 'libprogram.so')), 'arm64 shared object written');
});
