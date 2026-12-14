// examples/ffi-getters: the shape every standard C getter has - a pointer the LIBRARY owns - called
// from three different libraries. `-> borrowed string` copies the bytes and never frees the C
// pointer; the same declaration spelled `-> owned string` aborts in free(). Both directions are
// asserted here, because a test that only ran the good spelling would pass on a build that ignored
// the declaration entirely.
//
// Named getters: sqlite3_libversion, sqlite3_sourceid, sqlite3_errstr, mz_version, strerror.
// sqlite3_errmsg and sqlite3_column_text are the same shape but take a pointer argument, which this
// ABI cannot yet express (a single `const char*` parameter); they land with the C-string parameter
// type rather than being faked here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const root = new URL('..', import.meta.url).pathname;
const ruu = join(root, 'bin/ruu.js');
const src = join(root, 'examples/ffi-getters/main.ruu');
const sqliteA = join(root, 'compiler/backend/vendor/sqlite/libsqlite-host.a');
const sqliteAnd = join(root, 'compiler/backend/vendor/sqlite/libsqlite-android.a');
const minizA = join(root, 'compiler/backend/vendor/miniz/libminiz-host.a');
const minizAnd = join(root, 'compiler/backend/vendor/miniz/libminiz-android-arm64.a');
const dir = mkdtempSync(join(tmpdir(), 'ruu-getters-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function ensureArchives() {
  if (existsSync(sqliteA) && existsSync(minizA)) return;
  const s = spawnSync('sh', [join(root, 'compiler/backend/vendor/sqlite/build.sh')], { env: { ...process.env, RUU_ZIG: ZIG, RUU_VENDOR_HOST_ONLY: '1' }, encoding: 'utf8', timeout: 900000 });
  assert.equal(s.status, 0, (s.stdout + s.stderr).slice(-600));
  const m = spawnSync('sh', [join(root, 'compiler/backend/vendor/miniz/build.sh')], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 900000 });
  assert.equal(m.status, 0, (m.stdout + m.stderr).slice(-600));
}

test('ffi getters: five borrowed returns from three libraries, 10k rounds, exit 0', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  ensureArchives();
  const out = join(dir, 'host');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', `--link=${sqliteA}`, `--link=${minizA}`, `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 240000, cwd: root });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.match(lines[0], /^sqlite \d+\.\d+\.\d+$/);
  assert.match(lines[1], /^sqlite source \d{4}-\d{2}-\d{2} /);
  assert.equal(lines[2], 'sqlite errstr(26) file is not a database');
  assert.match(lines[3], /^miniz \d+\.\d+\.\d+$/);
  assert.equal(lines[4], 'strerror(2) No such file or directory');
  assert.equal(lines[5], 'complete(select 1;) 1, complete(select) 0, strlen(hello) 5');
  assert.equal(lines[6], '10000 rounds, 10000 identical');
  assert.equal(lines[7], 'ok');
});

test('ffi getters: the same declaration spelled owned dies in free(), which is the control', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  ensureArchives();
  const bad = join(dir, 'owned.ruu');
  // One line changed, in a program that otherwise never touches the value twice.
  const text = readFileSync(src, 'utf8').replace('extern "C" fn mz_version() -> borrowed string;', 'extern "C" fn mz_version() -> owned string;');
  writeFileSync(bad, text);
  const out = join(dir, 'owned');
  const b = spawnSync(process.execPath, [ruu, 'build', bad, '--backend=llvm', `--link=${sqliteA}`, `--link=${minizA}`, `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 240000, cwd: root });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'adopting a borrowed pointer must not be a clean exit');
  assert.equal(r.signal, 'SIGABRT', 'the adopting spelling must die in the allocator');
});

test('cstr: a return spelled cstr is refused, and it names both return spellings', () => {
  const f = join(dir, 'badret.ruu');
  writeFileSync(f, 'extern "C" fn f() -> cstr;\nfn main() { unsafe { print("x"); } }\n');
  const r = spawnSync(process.execPath, [ruu, 'check', f], { encoding: 'utf8', cwd: root });
  assert.notEqual(r.status, 0);
  // `cstr` resolves to a string type, so the refusal a reader gets is the general one - which is the
  // right message: it says the return must name an owner and prints both spellings.
  assert.match(r.stdout + r.stderr, /E0901.*return of string must say who owns the pointer/);
  assert.match(r.stdout + r.stderr, /-> owned string/);
  assert.match(r.stdout + r.stderr, /-> borrowed string/);
});

test('ffi getters: the interpreter refuses extern "C" by name', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8', timeout: 60000, cwd: root });
  assert.match(r.stdout + r.stderr, /runtime error \[extern\] extern "C" functions need the native llvm backend/);
});

test('ffi getters: android arm64 cross-build against both archives (a build, not a run)', { skip: !ZIG ? 'needs RUU_ZIG' : (!existsSync(sqliteAnd) || !existsSync(minizAnd)) && 'run the vendored build.sh for the android archives first' }, () => {
  const out = join(dir, 'and');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', '--target=aarch64-linux-android', `--link=${sqliteAnd}`, `--link=${minizAnd}`, `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 240000, cwd: root });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  assert.ok(existsSync(join(out, 'libprogram.so')), 'arm64 shared object written');
});
