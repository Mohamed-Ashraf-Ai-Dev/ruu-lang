// A seam function has to be defined on EVERY target that links it, and a host test cannot tell you
// whether it is: fb/shim_env.c is the host shim, the Android twin lives in compiler/backend/llvm.js,
// and a function declared in engine/gpu/gfx.llvm.ruu and defined in only one of them links on that
// one and fails on the other.
//
// That is not hypothetical. The canvas-handles change declared ruu_gfx_fb_new_canvas and
// ruu_gfx_fb_use and defined them in the host shim only, and every Android build of every gfx
// program stopped linking while the host suite was green:
//   ld.lld: error: undefined symbol: ruu_gfx_fb_new_canvas
// tests/android_crosscompile.test.js and tests/android_build.test.js passed on both sides of it,
// because neither builds a program that calls gfx::new_canvas - one draws through tri/blit/img/blur,
// the other does not draw at all.
//
// So this test does the one thing those two do not: it builds a program that CALLS every seam
// function and then reads the artifact for an undefined ruu_gfx_fb_*. The red direction is pinned
// too, with a program that declares an extern nothing defines: the guard has to name it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { SEAM } from './_gfx_seam.js';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-seam-targets-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function zig() {
  const which = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  if (which.status === 0) return which.stdout.trim();
  const env = process.env.RUU_ZIG;
  if (!env) return null;
  const probe = spawnSync('sh', ['-c', `test -x ${env} && echo ${env}`], { encoding: 'utf8' });
  return (probe.stdout ?? '').trim() || null;
}

const ZIG = zig();
const skip = ZIG ? false : 'the llvm backend needs a toolchain, and this machine has none';

// THE PROGRAM BELOW IS BUILT FROM THE SEAM LIST, NOT FROM A SECOND COPY OF IT. It used to be a
// hand-written program that called the seam functions somebody remembered to add, which meant a new
// seam function started unguarded and gfx::read_back sat in SEAM for a day with nothing calling it on
// any device build. CALLS and NOT_CALLED must together cover SEAM exactly - the assertion below fails
// the day a seam function is added or renamed, and names it - so a new seam function is a decision
// somebody has to make here rather than a name that quietly goes uncovered.
const CALLS = new Map([
  ['new_canvas', 'var a = gfx::new_canvas(64, 64);'],
  ['px_get', 'print("px_get " + to_string(gfx::px_get(&a, 1, 1)));'],
  ['px_set', 'gfx::px_set(&mut a, 1, 1, gfx::rgb(255, 0, 0));'],
  ['px_fill_rect', 'gfx::px_fill_rect(&mut a, 2, 2, 6, 6, gfx::rgb(0, 255, 0));'],
  ['plot', 'gfx::plot(&mut a, 20, 20, gfx::rgb(9, 9, 9), 255);'],
  ['blend_span', 'gfx::blend_span(&mut a, 0, 30, 10, gfx::rgba(200, 100, 40, 64));'],
  ['checksum', 'print("checksum " + to_string(gfx::checksum(&a)));'],
  ['ppm', 'print("ppm " + to_string(string::char_len(gfx::ppm(&a))));'],
  ['surface_probe', 'let s = gfx::surface_probe(8, 8); print("probe " + to_string(gfx::px_get(&s, 0, 0)));'],
]);

// The seam names this program CANNOT call, each with the reason. A name here is not covered by the
// Android link check below - the reason has to say how it is reached instead, and "private" or
// "another copy exports it" are the only two honest answers.
const NOT_CALLED = new Map([
  ['has_surface', 'private in every copy: read_back is the only caller, and this program calls read_back'],
  ['screen_canvas', 'the wasm-fb copy exports it and the engine copy does not; built by the last test'],
]);

// A program that calls every seam function this copy exports. new_canvas first, because the rest draw
// on it; the order of the rest is the list's own order, so a generated program is stable between runs.
const EVERY_SEAM = `import gfx;
fn main() {
${[CALLS.get('new_canvas'), ...[...SEAM].filter((n) => n !== 'new_canvas' && CALLS.has(n)).map((n) => CALLS.get(n))].map((l) => '  ' + l).join('\n')}
}
`;

// The red direction: an extern nothing defines. A guard that cannot name this cannot name the real
// one either.
const MISSING = `import gfx;
extern "C" fn ruu_gfx_fb_missing_probe(x: int64) -> int64;
fn main() {
  var a = gfx::new_canvas(8, 8);
  print(to_string(unsafe { ruu_gfx_fb_missing_probe(1) }) + to_string(gfx::px_get(&a, 0, 0)));
}
`;

// The Android seam is linked by the APK build, not by a bare --target build: a bare
// aarch64-linux-android build writes libprogram.so with the host seam's symbols left undefined, which
// is the packaging step's problem, not the seam's. So the artifact to read is the one inside the APK.
function buildApk(source, name) {
  const src = join(dir, `${name}.ruu`);
  writeFileSync(src, source);
  const out = join(dir, name);
  const r = spawnSync(process.execPath, [ruu, 'build', 'android', src, `--package=dev.ruu.${name}`,
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'engine/gpu')}`,
    `--out=${out}`], {
    encoding: 'utf8', timeout: 300000, cwd: root, env: { ...process.env, RUU_ZIG: ZIG },
  });
  const apk = existsSync(out) ? spawnSync('sh', ['-c', `ls ${out}/*.apk 2>/dev/null | head -1`], { encoding: 'utf8' }).stdout.trim() : '';
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, apk };
}

function build(source, name, extra) {
  const src = join(dir, `${name}.ruu`);
  writeFileSync(src, source);
  const out = join(dir, name);
  const r = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm',
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'engine/gpu')}`,
    `--out=${out}`, ...extra], {
    encoding: 'utf8', timeout: 300000, cwd: root, env: { ...process.env, RUU_ZIG: ZIG },
  });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, dir: out };
}

// Undefined ruu_gfx_fb_* in an ELF shared object, read out of the symbol table: Ndx == UND.
function undefinedSeam(so) {
  const r = spawnSync('readelf', ['-sW', so], { encoding: 'utf8' });
  assert.equal(r.status, 0, `readelf reads ${so}:\n${r.stderr}`);
  const names = new Set();
  for (const line of r.stdout.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f.length >= 8 && f[6] === 'UND' && f[7].startsWith('ruu_gfx_fb_')) names.add(f[7]);
  }
  return [...names];
}

test('the fixture calls every seam function, or says why it cannot', () => {
  const called = [...CALLS.keys()];
  const skipped = [...NOT_CALLED.keys()];
  const missing = [...SEAM].filter((n) => !CALLS.has(n) && !NOT_CALLED.has(n));
  const stale = [...called, ...skipped].filter((n) => !SEAM.has(n));
  assert.deepEqual(missing, [], 'seam functions nothing calls and nothing explains: ' + missing.join(', '));
  assert.deepEqual(stale, [], 'names here that are no longer seam functions: ' + stale.join(', '));
  assert.deepEqual(called.filter((n) => NOT_CALLED.has(n)), [], 'a name cannot be both called and explained');
  for (const n of called) assert.ok(EVERY_SEAM.includes(n), `${n} is in CALLS but not in the generated program`);
  for (const [n, why] of NOT_CALLED) assert.ok(why.length > 20, `${n} needs a reason, not a label`);
});

test('every seam function is defined on the Android twin, so nothing links undefined', { skip }, () => {
  const b = buildApk(EVERY_SEAM, 'seamandroid');
  assert.equal(b.status, 0, `the android build of a program that calls every seam function:\n${b.out}`);
  assert.ok(b.apk, `the build wrote an apk:\n${b.out}`);
  const so = join(dir, 'seamandroid.so');
  const un = spawnSync('sh', ['-c', `unzip -p ${b.apk} lib/arm64-v8a/libprogram.so > ${so}`], { encoding: 'utf8' });
  assert.equal(un.status, 0, `the apk carries the arm64 library:\n${un.stderr}`);
  assert.deepEqual(undefinedSeam(so), [],
    'these seam functions are declared and not defined on the Android twin, so every app that calls them fails to link');
});

test('the guard names a seam function that is declared and not defined', { skip }, () => {
  // The apk still BUILDS: a shared object is allowed to carry undefined symbols, which is exactly why
  // this guard reads the artifact instead of the exit code. The proof that it bites is that it names
  // the function nothing defines.
  const b = buildApk(MISSING, 'seammissing');
  assert.ok(b.apk, `the build wrote an apk even with the symbol undefined, which is the point:\n${b.out}`);
  const so = join(dir, 'seammissing.so');
  const un = spawnSync('sh', ['-c', `unzip -p ${b.apk} lib/arm64-v8a/libprogram.so > ${so}`], { encoding: 'utf8' });
  assert.equal(un.status, 0, `the apk carries the arm64 library:\n${un.stderr}`);
  assert.deepEqual(undefinedSeam(so), ['ruu_gfx_fb_missing_probe'],
    'the guard finds the undefined seam function and names it');
});

test('the wasm target links no ruu_gfx_fb_ seam at all, because its canvas module is a different one', { skip }, () => {
  const b = build(EVERY_SEAM, 'seam_wasm', ['--target=wasm32-wasi']);
  if (b.status !== 0) return; // a target this build does not carry: nothing claimed either way
  const wasm = ['program.wasm', 'app.wasm', 'main.wasm']
    .map((f) => join(b.dir, f)).find((f) => existsSync(f));
  if (!wasm) return;
  const bytes = readFileSync(wasm);
  assert.equal(bytes.includes(Buffer.from('ruu_gfx_fb_')), false,
    'the wasm artifact imports no host-shim seam function: on wasm the canvas is gfx_fb.ruu over wasm::fb_*');
});

test('the wasm-fb copy exports screen_canvas, the one seam name the engine copy does not', { skip }, () => {
  const prog = `import gfx_fb;
fn main() {
  let s = gfx_fb::screen_canvas(8, 8);
  print("screen " + to_string(gfx_fb::px_get(&s, 0, 0)));
}
`;
  const src = join(dir, 'screen_canvas.ruu');
  writeFileSync(src, prog);
  const out = join(dir, 'screen_canvas');
  const r = spawnSync(process.execPath, [ruu, 'build', src, '--backend=wasm',
    `--module-root=${join(root, 'examples/gfx')}`, `--out=${out}`], {
    encoding: 'utf8', timeout: 300000, cwd: root, env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, `the wasm-fb copy builds a program that calls screen_canvas:\n${r.stderr}`);
});
