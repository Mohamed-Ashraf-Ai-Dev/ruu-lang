// A real library with a real build system, built for Android with the shared bionic declarations
// and nothing else. libexpat is CMake, has no shim in this tree, and is small enough that its
// archive can be rebuilt in CI - which is why it is the worked example in docs/C_ABI.md.
//
// The five steps the build needs are in tools/android-cmake/build-expat-android.sh, each with its
// reason. This test is what keeps the recipe honest: the archive it produces is arm64, it links
// into an Android Ruu program, and the same source built for the host answers through the binding
// in a run. Android is a BUILD here, not a run: there is no device and no emulator on this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const root = new URL('..', import.meta.url).pathname;
const ruu = join(root, 'bin/ruu.js');
const bionic = join(root, 'compiler/backend/vendor/bionic/include');
const dir = mkdtempSync(join(tmpdir(), 'ruu-expat-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// expat 2.6.2, pinned by hash: a tarball that hashes differently is not the library this recipe
// was proved on, and a build from a different one proves nothing about this one.
const EXPAT_URL = 'https://github.com/libexpat/libexpat/releases/download/R_2_6_2/expat-2.6.2.tar.gz';
const SHA256 = 'd4cf38d26e21a56654ffe4acd9cd5481164619626802328506a2869afab29ab3';
const tarball = join(dir, 'expat.tar.gz');
const src = join(dir, 'expat-2.6.2');
function ensureSource() {
  if (existsSync(join(src, 'CMakeLists.txt'))) return;
  const dl = spawnSync('curl', ['-sSL', '--max-time', '120', '-o', tarball, EXPAT_URL], { encoding: 'utf8' });
  assert.equal(dl.status, 0, `downloading expat failed: ${dl.stderr}`);
  const got = spawnSync('sha256sum', [tarball], { encoding: 'utf8' }).stdout.split(/\s+/)[0];
  assert.equal(got, SHA256, 'the expat tarball is not the one this recipe was proved on');
  const x = spawnSync('tar', ['xzf', tarball, '-C', dir], { encoding: 'utf8' });
  assert.equal(x.status, 0, x.stderr);
}

test('expat: its own CMake builds an arm64 archive against the shared bionic set', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  ensureSource();
  const out = join(dir, 'libexpat-and.a');
  const r = spawnSync('sh', [join(root, 'tools/android-cmake/build-expat-android.sh'), src, join(dir, 'build-and'), out],
    { encoding: 'utf8', env: { ...process.env, ZIG_ANDROID_CC: ZIG, BIONIC_INCLUDE: bionic }, timeout: 300000 });
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-1200));
  assert.ok(existsSync(out), 'archive written');
  const head = readFileSync(out).subarray(0, 8).toString('latin1');
  assert.equal(head, '!<arch>\n', 'a real ar archive');
  const prog = join(dir, 'prog.ruu');
  writeFileSync(prog, 'extern "C" fn XML_ExpatVersion() -> borrowed string;\nfn main() { unsafe { print("expat {XML_ExpatVersion()}"); } }\n');
  const b = spawnSync(process.execPath, [ruu, 'build', prog, '--backend=llvm', '--target=aarch64-linux-android', `--link=${out}`, `--out=${join(dir, 'and')}`],
    { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 300000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-1200));
  assert.ok(existsSync(join(dir, 'and', 'libprogram.so')), 'arm64 shared object written');
});

test('expat: the same source built for the host answers through the binding, in a run', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  ensureSource();
  const build = join(dir, 'build-host');
  const cfg = spawnSync('cmake', [src, '-B', build, '-DCMAKE_BUILD_TYPE=Release', '-DEXPAT_SHARED_LIBS=OFF',
    '-DEXPAT_BUILD_TESTS=OFF', '-DEXPAT_BUILD_EXAMPLES=OFF', '-DEXPAT_BUILD_TOOLS=OFF', '-DEXPAT_BUILD_DOCS=OFF'], { encoding: 'utf8', timeout: 300000 });
  assert.equal(cfg.status, 0, (cfg.stdout + cfg.stderr).slice(-1200));
  const mk = spawnSync('cmake', ['--build', build, '-j', '4'], { encoding: 'utf8', timeout: 300000 });
  assert.equal(mk.status, 0, (mk.stdout + mk.stderr).slice(-1200));
  const prog = join(dir, 'prog.ruu');
  writeFileSync(prog, 'extern "C" fn XML_ExpatVersion() -> borrowed string;\nfn main() { unsafe { print("expat {XML_ExpatVersion()}"); } }\n');
  const out = join(dir, 'host');
  const b = spawnSync(process.execPath, [ruu, 'build', prog, '--backend=llvm', `--link=${join(build, 'libexpat.a')}`, `--out=${out}`],
    { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 300000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-1200));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.trim(), /^expat expat_2\.6\.2$/);
});

test('expat: autotools builds the same archive, with a link test that produces a shared object', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  ensureSource();
  const out = join(dir, 'libexpat-at.a');
  const r = spawnSync('sh', [join(root, 'tools/android-cmake/build-expat-autotools.sh'), src, join(dir, 'build-at'), out],
    { encoding: 'utf8', env: { ...process.env, ZIG_ANDROID_CC: ZIG, BIONIC_INCLUDE: bionic }, timeout: 300000 });
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-1200));
  assert.ok(existsSync(out), 'archive written');
  const prog = join(dir, 'prog.ruu');
  writeFileSync(prog, 'extern "C" fn XML_ExpatVersion() -> borrowed string;\nfn main() { unsafe { print("expat {XML_ExpatVersion()}"); } }\n');
  const b = spawnSync(process.execPath, [ruu, 'build', prog, '--backend=llvm', '--target=aarch64-linux-android', `--link=${out}`, `--out=${join(dir, 'and-at')}`],
    { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG }, timeout: 300000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-1200));
  assert.ok(existsSync(join(dir, 'and-at', 'libprogram.so')), 'arm64 shared object written from the autotools archive');
});
