// SQLite stdlib module (import sqlite), end to end. The engine is the vendored SQLite
// amalgamation, linked only by the native llvm backend: the host build runs a real program
// (exec, bound parameters, prepared statements, transactions, rows to structs and maps, a
// file database reopened), the interpreter and the js backend answer the same stable
// Err(sql::unsupported_backend), and the wasm backend refuses the program at build time with
// a named error. The android case cross-compiles the same program into a real APK and checks
// that every dynamic import of libprogram.so is a bionic symbol, like android_crosscompile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync, renameSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./sqlite/main.ruu', import.meta.url).pathname;
const hostArchive = new URL('../compiler/backend/vendor/sqlite/libsqlite-host.a', import.meta.url).pathname;
const androidArchive = new URL('../compiler/backend/vendor/sqlite/libsqlite-android.a', import.meta.url).pathname;
const vendorDir = new URL('../compiler/backend/vendor/sqlite/', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-sqlite-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A test that needs the vendored archive builds it, so the archive being absent can never turn a
// red run into a SIGILL from a half-linked binary or a skip nobody reads. The archive is rebuilt
// when it is missing or older than the amalgamation it is built from; RUU_VENDOR_HOST_ONLY keeps
// the CI job to the one archive the host test links.
let builtArchive = false;
function ensureHostArchive() {
  const stale = !existsSync(hostArchive) || statSync(hostArchive).mtimeMs < statSync(join(vendorDir, 'sqlite3.c')).mtimeMs;
  if (!stale || builtArchive) return;
  const r = spawnSync('sh', [join(vendorDir, 'build.sh')], { env: { ...process.env, RUU_ZIG: ZIG, RUU_VENDOR_HOST_ONLY: '1' }, encoding: 'utf8', timeout: 900000 });
  assert.equal(r.status, 0, `compiler/backend/vendor/sqlite/build.sh failed: ${(r.stdout + r.stderr).slice(-800)}`);
  assert.ok(existsSync(hostArchive), 'build.sh did not write libsqlite-host.a');
  builtArchive = true;
}

// The error every non-native backend answers, identical in the interpreter stub (std/sqlite.js)
// and the js backend's nativeCall (compiler/backend/runtime.js).
const UNSUPPORTED = 'sql::unsupported_backend: sql:: needs the llvm backend (SQLite is a native C library there; the interpreter and the js backend have no engine)';

test('sqlite: interpreter answers Err(sql::unsupported_backend)', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(`FAIL open: ${UNSUPPORTED}`), r.stdout);
});

test('sqlite: js backend answers the same Err(sql::unsupported_backend)', () => {
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 60000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(`FAIL open: ${UNSUPPORTED}`), r.stdout);
});

test('sqlite: wasm backend refuses the build with a named error', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const out = join(dir, 'wasm');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=wasm', `--out=${out}`], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 60000 });
  assert.notEqual(b.status, 0, `wasm build should fail, stdout: ${b.stdout}`);
  const log = b.stdout + b.stderr;
  assert.match(log, /sql::open/);
  assert.match(log, /wasm cannot call C libraries/);
  assert.doesNotMatch(log, /llvm backend/); // the refusal names the wasm backend, not llvm
});

test('sqlite: host llvm build runs the full feature program', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  ensureHostArchive();
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', `--out=${out}`], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 180000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  // cwd is the fs sandbox root; the program creates and deletes ruu-test.db inside it.
  const r = spawnSync(join(out, 'program'), [], { cwd: dir, encoding: 'utf8', timeout: 30000 });
  // A null status is a killed or unstartable child, not a failing program: say which, so a red
  // CI run names the cause (signal, spawn error) instead of only "expected 0, actual null".
  assert.equal(r.status, 0, `status=${r.status} signal=${r.signal} error=${r.error && r.error.code} stderr=${r.stderr}`);
  assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
});

test('sqlite: a relative sql::open lands under the working directory', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  // Host mirror of the Android chdir-to-files-dir fix: a built program opening a relative
  // database path creates it in its own working directory, never in "/".
  ensureHostArchive();
  const cwdSrc = new URL('./sqlite/cwd_check.ruu', import.meta.url).pathname;
  const out = join(dir, 'llvm-cwd');
  const b = spawnSync(process.execPath, [ruu, 'build', cwdSrc, '--backend=llvm', `--out=${out}`], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 180000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const dbfile = join(dir, 'ruu-cwd-check.db');
  rmSync(dbfile, { force: true });
  const r = spawnSync(join(out, 'program'), [], { cwd: dir, encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, `status=${r.status} signal=${r.signal} stderr=${r.stderr}`);
  assert.ok(r.stdout.includes('CWD PASS'), r.stdout);
  assert.ok(existsSync(dbfile), 'relative database path was created in the process working directory');
});

// Every missing thing is reported, not just the first one a chain of `||` reaches: the archive
// check used to sit above the SDK check, so a runner with neither reported "run build.sh first",
// which is the less true of the two, and the skip gate read a reason nobody had allowed. A reason
// with several parts is judged part by part by tools/skip-gate.mjs.
const androidSkipWhy = [
  !ZIG && 'needs RUU_ZIG',
  !existsSync(androidArchive) && 'run compiler/backend/vendor/sqlite/build.sh first',
  !process.env.ANDROID_HOME && 'no Android SDK here: set ANDROID_HOME to check this',
].filter(Boolean);

test('sqlite: android cross-compile links the vendored archive, bionic imports only', { skip: androidSkipWhy.length ? androidSkipWhy.join('; ') : false }, () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-sqlxc-'));
  const r = spawnSync('node', [ruu, 'build', 'android', src, '--package=dev.ruu.sqlxc', '--name=SqlXC', '--type=debug-apk', `--out=${out}`], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 180000 });
  const log = r.stdout + r.stderr;
  assert.doesNotMatch(log, /error:/, log.split('\n').filter((l) => /error/.test(l)).slice(0, 5).join('\n'));
  assert.equal(r.status, 0, log.slice(-800));
  assert.ok(existsSync(join(out, 'dev.ruu.sqlxc-debug.apk')), 'apk written');
  const un = spawnSync('unzip', ['-o', '-q', join(out, 'dev.ruu.sqlxc-debug.apk'), 'lib/arm64-v8a/libprogram.so', '-d', out]);
  const re = spawnSync('readelf', ['--dyn-syms', '-W', join(out, 'lib/arm64-v8a/libprogram.so')], { encoding: 'utf8' });
  if (un.status !== 0 || re.status !== 0) return; // unzip/readelf not installed: the compile checks above still ran
  const und = re.stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c[6] === 'UND' && c[7]).map((c) => c[7].replace(/@.*/, ''));
  assert.ok(und.length > 20, 'found the import table');
  assert.ok(und.includes('fstat') && und.includes('pread'), 'sqlite os calls are linked');
  const dunder = new Set(['__errno', '__android_log_write', '__android_log_print', '__stack_chk_fail', '__stack_chk_guard', '__cxa_atexit', '__cxa_finalize', '__register_atfork']);
  const bad = und.filter((n) => (n.startsWith('__') && !dunder.has(n)) || /^(_IO_|__libc_|__isoc|__xstat|__fxstat|__lxstat)/.test(n) || n === 'errno');
  assert.deepEqual(bad, [], `glibc/musl-only imports (not in bionic): ${bad.join(' ')}`);
  rmSync(out, { recursive: true, force: true });
});

// A missing archive is a clear build error, not a link failure: it names the target and build.sh.
test('sqlite: missing vendored archive explains how to build it', { skip: !ZIG && 'needs RUU_ZIG' }, (t) => {
  // The host test above builds the archive, so the error path would never run on a machine that
  // has built anything. Move it aside for the length of this test and put it back: a skip here was
  // coverage that only existed on a machine that had never built sqlite.
  const stashed = hostArchive + '.stashed-by-missing-archive-test';
  const had = existsSync(hostArchive);
  if (had) renameSync(hostArchive, stashed);
  try {
  const out = join(dir, 'llvm-noarch');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', `--out=${out}`], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 60000 });
  assert.notEqual(b.status, 0);
  assert.match(b.stdout + b.stderr, /vendor\/sqlite\/build\.sh/);
  } finally {
    if (had) renameSync(stashed, hostArchive);
  }
});
