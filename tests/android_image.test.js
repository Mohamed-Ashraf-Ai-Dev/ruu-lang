// img:: inside an APK built by `ruu build android`. The stb archive is built on first use (it was
// never committed and nothing built it, so every img:: Android build used to be refused), the APK
// is built from examples/android-image, and the same draw code the device loop calls is rendered on
// the host and checked pixel by pixel: the transparent corners of the sprite show the checkerboard,
// the opaque centre shows the sprite colour. A host render is not a device run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');

test('the row blend behind img::blit has one source, shared by the runtime and the host seam', () => {
  const shim = readFileSync(join(root, 'fb/shim_env.c'), 'utf8');
  const rt = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');
  assert.match(shim, /#include "\.\.\/compiler\/backend\/fbrow\/blend_row\.h"/);
  assert.ok(rt.includes('${FB_BLEND_ROW_SRC}') && rt.includes("'./fbrow/blend_row.h'"));
  for (const [name, text] of [['shim_env.c', shim], ['llvm.js', rt]]) assert.ok(!/src\[0\] \* a/.test(text), `${name} must not carry its own copy of the blend arithmetic`);
});

test('a cross target with no framebuffer links, and its img:: stubs say why they cannot draw', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  // RUU_NO_FB is defined for a cross target: nothing links fb/shim_env.c for it, and on Mach-O an
  // undefined weak reference does not link at all. The four drawing entry points exist there as
  // stubs, and each traps with a message naming the missing seam instead of answering 0 - "not
  // drawn" - which the caller reads as a frame that was drawn. Both halves are asserted: the link
  // succeeds, and the message is in the linked binary, which is only true if the stub compiled and
  // was kept.
  const d = mkdtempSync(join(tmpdir(), 'ruu-crossstub-'));
  try {
    const src = join(d, 'probe.ruu');
    writeFileSync(src, 'fn main() {\n  var px: Vec<uint32> = Vec::new();\n  var i = 0;\n  while i < 4 { px.push(4294901760 as uint32); i += 1; }\n  print(to_string(img::blit_rect(&px, 2, 0, 0, 2, 2, 0, 0)));\n  print(to_string(img::blit(0, 0, 0, 0, 0)));\n}\n');
    const out = join(d, 'out');
    const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', '--target=x86_64-macos', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    const exe = readFileSync(join(out, 'program'));
    assert.match(exe.toString('latin1'), /needs a framebuffer and this target has no fb seam/, 'the stub must be in the binary, and it must say what is missing');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('the bench example draws with the same draw.ruu as the image example, not a stale copy', () => {
  const a = readFileSync(join(root, 'examples/android-image/draw.ruu'), 'utf8');
  const b = readFileSync(join(root, 'examples/android-image-bench/draw.ruu'), 'utf8');
  assert.equal(b, a, 'examples/android-image-bench/draw.ruu has drifted from examples/android-image/draw.ruu; copy it over rather than editing one side');
});

test('the on-demand host stb archive is built for the baseline CPU, not the build machine', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-stbcpu-'));
  const out = join(d, 'libstb-host.a');
  const r = spawnSync('sh', [join(root, 'compiler/backend/vendor/stb/build.sh'), ZIG, 'native', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const sh = readFileSync(join(root, 'compiler/backend/vendor/stb/build.sh'), 'utf8');
  assert.match(sh, /native\) EXTRA="-mcpu=baseline"/);
  assert.ok(existsSync(out));
});

test('an android APK with img:: builds, and the shared draw code respects alpha', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-img-'));
  // The archive is built into a per-user cache, never the package directory (a global install is
  // read-only). HOME is isolated too: stbCacheDirs() falls back to ~/.cache/ruu and then to a
  // per-uid /tmp cache, so an archive left by an earlier build on this machine would be found
  // there and the build would link it without ever writing the cache this test watches.
  const cache = join(d, 'cache');
  const env = { ...process.env, RUU_CACHE_DIR: cache, TMPDIR: d, HOME: join(d, 'home'), XDG_CACHE_HOME: join(d, 'home', '.cache') };
  mkdirSync(join(d, 'home'), { recursive: true });
  const b = spawnSync('node', [ruu, 'build', 'android', join(root, 'examples/android-image/main.ruu'), '--package=dev.ruu.image', '--name=RuuImage', '--type=debug-apk', `--out=${d}`], { env, encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  // The APK is named from the package the command line passes, dev.ruu.image: the img0 truncation
  // this used to expect came from an older package-name rule and made this line fail against a
  // build that had produced the APK correctly.
  assert.match(b.stdout, /apk built: .*dev\.ruu\.image-debug\.apk/);
  // Per ABI, and the cache key is a hash of the build script and the sources, so it is read from
  // the directory rather than written down here. The old assertion looked for libstb-android.a,
  // the name from before the archives went per-ABI: it watched a filename the build had stopped
  // producing, so it failed against a build that was doing exactly the right thing, and said the
  // archive "was not built" when it had been built twice.
  const vendor = join(cache, 'vendor');
  // A raw readdirSync here threw ENOENT and named a temp path, which reads as a broken test. What
  // it means is that the build produced no per-target stb archive at all, so nothing was linked
  // from the cache: the archives are missing in this environment.
  assert.ok(existsSync(vendor), `no stb archive cache at ${vendor}: the build produced no per-target libstb-*.a for android-arm64/android-x86_64, so the archives are missing in this environment`);
  const stbKeys = readdirSync(vendor).filter((k) => k.startsWith('stb-'));
  assert.equal(stbKeys.length, 1, `expected one stb cache key, got ${stbKeys.join(', ') || 'none'}`);
  for (const abi of ['android-arm64', 'android-x86_64']) {
    const a = join(cache, 'vendor', stbKeys[0], `libstb-${abi}.a`);
    assert.ok(existsSync(a), `libstb-${abi}.a was built into the cache`);
    assert.ok(statSync(a).size > 4096, `libstb-${abi}.a is too small to be the archive`);
  }
  assert.deepEqual(readdirSync(join(root, 'compiler/backend/vendor/stb')).filter((f) => /^libstb-.*\.a$/.test(f)), [], 'the package directory stayed untouched');

  const shim = join(d, 'shim_env.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-c', join(root, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const h = spawnSync('node', [ruu, 'build', join(root, 'examples/android-image/host_render.ruu'), '--backend=llvm', `--link=${shim}`, `--out=${d}`], { env, encoding: 'utf8' });
  assert.equal(h.status, 0, h.stdout + h.stderr);
  // img::blit (one native call per sprite) leaves the same pixels as the per-pixel Ruu blit_img,
  // clipped or not.
  const bc = spawnSync('node', [ruu, 'build', join(root, 'examples/android-image/blit_check.ruu'), '--backend=llvm', `--link=${shim}`, `--out=${join(d, 'bc')}`], { env, encoding: 'utf8' });
  assert.equal(bc.status, 0, bc.stdout + bc.stderr);
  const bcRun = spawnSync(join(d, 'bc', 'program'), [], { encoding: 'utf8' });
  assert.match(bcRun.stdout, /blit_check: ALL SAME/, bcRun.stdout);
  const run = spawnSync(join(d, 'program'), [], { env: { ...env, FB_DUMP: '1' }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /status: decoded 48x48 px0=3862702080 ctr=3867439359 all=3645458100 OK/);
  const buf = readFileSync('/tmp/fb_dump.ppm');
  const m = /^P6\n(\d+) (\d+)\n255\n/.exec(buf.subarray(0, 32).toString('latin1'));
  const w = Number(m[1]);
  const px = buf.subarray(m[0].length);
  const at = (x, y) => [px[(y * w + x) * 3], px[(y * w + x) * 3 + 1], px[(y * w + x) * 3 + 2]];
  // sprite drawn 1:1 at (60,360); the checkerboard cell there is (1,6): odd sum -> dark grey (90)
  assert.deepEqual(at(61, 361), [90, 90, 90], 'transparent corner shows the checkerboard');
  const c = at(60 + 24, 360 + 24);
  assert.ok(c[0] > 200 && c[1] < 200 && c[2] < 200, `opaque centre is the sprite colour, got ${c}`);
});

test('the archive the android link reads is the one the build wrote into the cache', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  // Where the linker's libstb-android-*.a comes from was assumed, not traced: it is produced by
  // this build, on first use, into the cache directory (stbCacheDirs: RUU_CACHE_DIR, then
  // XDG_CACHE_HOME, then ~/.cache/ruu, then a per-uid /tmp cache), and it is the path the android
  // link line carries (llvm.js: the -shared link for libprogram.so). Both halves are asserted here
  // against the build itself: a poisoned file at that path fails the build and is named in the
  // failure, and deleting it makes the next build write it again, so nothing outside the cache is
  // supplying it.
  const d = mkdtempSync(join(tmpdir(), 'ruu-stbprov-'));
  try {
    const cache = join(d, 'cache');
    const env = { ...process.env, RUU_CACHE_DIR: cache, TMPDIR: d, HOME: join(d, 'home'), XDG_CACHE_HOME: join(d, 'home', '.cache') };
    mkdirSync(join(d, 'home'), { recursive: true });
    const build = (out) => spawnSync('node', [ruu, 'build', 'android', join(root, 'examples/android-image/main.ruu'), '--package=dev.ruu.image', '--name=RuuImage', '--type=debug-apk', `--out=${out}`], { env, encoding: 'utf8' });
    const first = build(join(d, 'one'));
    assert.equal(first.status, 0, first.stdout + first.stderr);
    const vendor = join(cache, 'vendor');
    assert.ok(existsSync(vendor), `no stb archive cache at ${vendor}: the build produced no per-target libstb-*.a for android-arm64/android-x86_64, so the archives are missing in this environment`);
    const key = readdirSync(vendor).find((k) => k.startsWith('stb-'));
    assert.ok(key, 'the build wrote no stb cache key');
    const arm = join(cache, 'vendor', key, 'libstb-android-arm64.a');
    assert.ok(existsSync(arm), 'no arm64 archive in the cache');

    writeFileSync(arm, 'not an archive');
    const bad = build(join(d, 'two'));
    const said = bad.stdout + bad.stderr;
    assert.notEqual(bad.status, 0, 'a build whose link reads a poisoned archive must fail');
    assert.ok(said.includes(arm), `the failure must name the archive it read, got:\n${said.slice(-600)}`);

    rmSync(arm);
    const again = build(join(d, 'three'));
    assert.equal(again.status, 0, again.stdout + again.stderr);
    assert.ok(existsSync(arm) && statSync(arm).size > 4096, 'the archive was rebuilt into the cache');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
