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

// EVERY SEAM FUNCTION, called. If one of these is declared and not defined on a target, the link
// there fails and this program is what makes it fail here rather than in an app.
const EVERY_SEAM = `import gfx;
fn main() {
  var a = gfx::new_canvas(64, 64);
  gfx::clear(&mut a, gfx::rgb(0, 0, 0));
  gfx::px_set(&mut a, 1, 1, gfx::rgb(255, 0, 0));
  gfx::px_fill_rect(&mut a, 2, 2, 6, 6, gfx::rgb(0, 255, 0));
  gfx::fill_rect(&mut a, 8, 8, 12, 12, gfx::rgba(0, 0, 255, 128));
  gfx::plot(&mut a, 20, 20, gfx::rgb(9, 9, 9), 255);
  gfx::blend_span(&mut a, 0, 30, 10, gfx::rgba(200, 100, 40, 64));
  let p = gfx::px_get(&a, 1, 1);
  let s = gfx::surface_probe(8, 8);
  let q = gfx::px_get(&s, 0, 0);
  let c = gfx::checksum(&a);
  let t = gfx::ppm(&a);
  print("p=" + to_string(p) + " q=" + to_string(q) + " c=" + to_string(c) + " t=" + to_string(string::char_len(t)));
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

function build(source, name, extra, backend = 'llvm') {
  const src = join(dir, `${name}.ruu`);
  writeFileSync(src, source);
  return buildFile(src, name, extra, backend);
}

// The same, for a program that already lives in the tree (the wasm canvas apps do).
function buildFile(file, name, extra, backend = 'llvm') {
  const out = join(dir, name);
  const r = spawnSync(process.execPath, [ruu, 'build', file, `--backend=${backend}`,
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'engine/gpu')}`,
    `--module-root=${join(root, 'examples/gfx')}`,
    `--out=${out}`, ...extra], {
    encoding: 'utf8', timeout: 300000, cwd: root, env: { ...process.env, RUU_ZIG: ZIG },
  });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, dir: out };
}

// Every ruu_* name in an artifact, read as bytes: a wasm module keeps its function names in the
// name section and an ELF keeps them in .symtab, and in both the name is the bytes.
function ruuNamesIn(file) {
  const text = readFileSync(file).toString('latin1');
  return [...new Set([...text.matchAll(/ruu_[A-Za-z0-9_]+/g)].map((m) => m[0]))];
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

// WHICH LINK MODE THIS RUN IS IN, and it is not the same in every environment. The compiler adds
// -Wl,--no-undefined to the Android link only when it has a real NDK sysroot (llvm.js:5482 ndkDir
// from RUU_NDK, :5495 strictLink, :5499-5506 the flag), so in a job that installs the NDK - the
// release job does, release.yml:222 - a shared object may NOT carry an undefined symbol: the link
// refuses the program and no apk is written. Without an NDK the same program links, and the symbol
// sits in the artifact as UND. Both are correct for their environment, and what this row pins is
// the same in both: the guard NAMES the function nothing defines. So it reads whichever shape the
// environment produces and says which one it read.
function androidLinkMode() {
  const ndk = process.env.RUU_NDK ?? '';
  const api = process.env.RUU_NDK_API || '24';
  const sysroot = ndk ? join(ndk, 'toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/aarch64-linux-android', api) : '';
  const libc = sysroot ? join(sysroot, 'libc.so') : '';
  return { ndk, sysroot, libc, strict: !!(libc && existsSync(libc)) };
}

test('the guard names a seam function that is declared and not defined', { skip }, (t) => {
  const mode = androidLinkMode();
  const b = buildApk(MISSING, 'seammissing');
  // Said out loud rather than assumed: a green has to show which half it exercised, and a red has
  // to show which environment produced it. A row that silently takes a different path in two
  // environments can be green in both for the wrong reason.
  t.diagnostic(`android link mode strictLink=${mode.strict} (RUU_NDK=${mode.ndk || 'unset'}, sysroot=${mode.sysroot || 'none'}, libc.so=${mode.libc ? (existsSync(mode.libc) ? 'present' : 'absent') : 'none'}): ${mode.strict ? '-Wl,--no-undefined is in force, so the link must refuse and name the symbol' : 'no --no-undefined, so the build must write an apk that carries the symbol as UND'}`);
  if (mode.strict) {
    // The proof that the guard bites is that the refusal NAMES the function nothing defines, not
    // that it failed: under --no-undefined a missing bionic stub or a bad flag would fail too, and
    // the name is what tells those apart.
    assert.notEqual(b.status, 0, `under -Wl,--no-undefined the link must refuse this program, and it exited 0:\n${b.out}`);
    assert.equal(b.apk, '', `the refused build wrote no apk:\n${b.out}`);
    assert.match(b.out, /ruu_gfx_fb_missing_probe/,
      `the refusal names the function nothing defines, and not some other undefined symbol:\n${b.out}`);
    return;
  }
  assert.ok(b.apk, `the build wrote an apk even with the symbol undefined, which is the point:\n${b.out}`);
  const so = join(dir, 'seammissing.so');
  const un = spawnSync('sh', ['-c', `unzip -p ${b.apk} lib/arm64-v8a/libprogram.so > ${so}`], { encoding: 'utf8' });
  assert.equal(un.status, 0, `the apk carries the arm64 library:\n${un.stderr}`);
  assert.deepEqual(undefinedSeam(so), ['ruu_gfx_fb_missing_probe'],
    'the guard finds the undefined seam function and names it');
});

// THE WASM HALF, and it is a different claim from the other two. The canvas a wasm program draws on
// is not the host seam: it is the `wasm` module (std/wasm.js), whose framebuffer the C runtime owns
// and exports as ruu_fb_ptr / ruu_fb_width / ruu_fb_height. A wasm program cannot even name a gfx::
// function - the module has only the llvm implementation, and the refusal says so in those words -
// so what this case pins is not "the seam is not referenced" but "the seam is not in the module".
//
// THE INSTRUMENT IS A DEBUG BUILD, and that is the whole of it. In the default release mode the name
// section is stripped: the artifact then carries 7 ruu_ names, all of them export names, so "no seam
// name" and "no names at all" print the same thing and the assertion would pass on a module that had
// linked the seam. In debug the same program names 56 runtime functions - ruu_rt_trap among them - so
// the artifact is one where a linked seam function WOULD be named, and the case asserts that it is
// not. Absent, not unreferenced.
//
// THE RED DIRECTION IS A REAL ARTIFACT FROM THIS TREE, not a synthetic buffer: the host build of
// EVERY_SEAM, whose object file carries the ruu_gfx_fb_ names. The same scan that returns nothing for
// the wasm module returns them for that one, so an empty result here is a measurement.
const SEAM_PREFIX = 'ruu_gfx_fb_';

test('a wasm canvas program builds, and the module names no ruu_gfx_fb_ seam at all', { skip, timeout: 300000 }, () => {
  // A REAL wasm canvas program, and its own header documents this command:
  // examples/gfx/pad_wasm.ruu: "ruu build examples/gfx/pad_wasm.ruu --backend=wasm --target=html".
  // It draws its paper, its swatches and its labels through the wasm module, which is the only way a
  // Ruu program reaches real type in a browser.
  const b = buildFile(join(root, 'examples/gfx/pad_wasm.ruu'), 'seamwasm', ['--mode=debug'], 'wasm');
  assert.equal(b.status, 0, `the wasm build of examples/gfx/pad_wasm.ruu:\n${b.out}`);
  const wasm = join(b.dir, 'program.wasm');
  assert.ok(existsSync(wasm), `the build wrote program.wasm:\n${b.out}`);
  const names = ruuNamesIn(wasm);
  // The instrument first: a module whose names were stripped cannot answer this question, and would
  // answer it the same way either way.
  assert.ok(names.includes('ruu_rt_trap'),
    `the debug module names its own runtime functions, so a linked seam function would be named too; it carries ${names.length} ruu_ names and not ruu_rt_trap: ${names.slice(0, 40).join(' ')}`);
  assert.ok(readFileSync(wasm).includes(Buffer.from('pointer_down')),
    'the artifact is the drawing pad with its canvas event surface, not a program that draws nothing');
  assert.deepEqual(names.filter((n) => n.startsWith(SEAM_PREFIX)), [],
    "the wasm module carries no host-shim seam function at all: on wasm the canvas is the wasm module over the C runtime's own framebuffer (ruu_fb_ptr / ruu_fb_width / ruu_fb_height)");
  // The same scan, on the artifact of a program that does call every seam function on the host.
  const host = build(EVERY_SEAM, 'seamhostscan', [], 'llvm');
  assert.equal(host.status, 0, `the host build of the program that calls every seam function:\n${host.out}`);
  const hostSeam = ruuNamesIn(join(host.dir, 'program.o')).filter((n) => n.startsWith(SEAM_PREFIX));
  assert.notDeepEqual(hostSeam, [],
    'the same scan finds the seam names in the host object file, so the empty result on the wasm module is a measurement and not a broken scan');
});
