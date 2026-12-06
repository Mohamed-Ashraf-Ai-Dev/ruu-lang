// img:: inside an APK built by `ruu build android`. The stb archive is built on first use (it was
// never committed and nothing built it, so every img:: Android build used to be refused), the APK
// is built from examples/android-image, and the same draw code the device loop calls is rendered on
// the host and checked pixel by pixel: the transparent corners of the sprite show the checkerboard,
// the opaque centre shows the sprite colour. A host render is not a device run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync, readdirSync, writeFileSync, statSync, copyFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');

// The vendored stb archives in the checkout are a local build artifact, not part of the tree: CI
// builds them into compiler/backend/vendor/stb before any suite runs. stbLink() prefers that
// directory over the per-user cache - the documented order - so a test that wants to watch the
// cache has to move them aside and put them back, and a test that runs where they exist has to
// expect them to answer. Watching the cache without doing this is watching a directory the build
// never writes, and forbidding the archives outright forbids what the job itself just built.
const STB_DIR = join(root, 'compiler/backend/vendor/stb');
const stbPackageArchives = () => readdirSync(STB_DIR).filter((f) => /^libstb-.*\.a$/.test(f));
function withoutPackageArchives(fn) {
  const stash = mkdtempSync(join(tmpdir(), 'ruu-stbaside-'));
  const moved = stbPackageArchives();
  try {
    for (const f of moved) { copyFileSync(join(STB_DIR, f), join(stash, f)); unlinkSync(join(STB_DIR, f)); }
    return fn(moved);
  } finally {
    for (const f of moved) { copyFileSync(join(stash, f), join(STB_DIR, f)); }
    rmSync(stash, { recursive: true, force: true });
  }
}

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
  // stbLink() has two directions and this test now covers both, because the old version assumed
  // the second one only and failed in CI, where the job builds the archives into the checkout
  // before any suite runs.
  const cache = join(d, 'cache');
  const env = { ...process.env, RUU_CACHE_DIR: cache, TMPDIR: d, HOME: join(d, 'home'), XDG_CACHE_HOME: join(d, 'home', '.cache') };
  mkdirSync(join(d, 'home'), { recursive: true });
  const buildApk = (out) => spawnSync('node', [ruu, 'build', 'android', join(root, 'examples/android-image/main.ruu'), '--package=dev.ruu.image', '--name=RuuImage', '--type=debug-apk', `--out=${out}`], { env, encoding: 'utf8' });

  // Direction 1, where the checkout carries the archives (CI, and any tree that ran build.sh): the
  // package archive answers first and the build writes nothing, anywhere. The listing is compared
  // before and after so this can only fire when a file appears during the build, and it names the
  // file when one does.
  const pkgBefore = readdirSync(STB_DIR).sort();
  if (stbPackageArchives().length) {
    const b = buildApk(join(d, 'pkg'));
    assert.equal(b.status, 0, b.stdout + b.stderr);
    // The APK is named from the package the command line passes, dev.ruu.image: the img0 truncation
    // this used to expect came from an older package-name rule and made this line fail against a
    // build that had produced the APK correctly.
    assert.match(b.stdout, /apk built: .*dev\.ruu\.image-debug\.apk/);
    const vend = join(cache, 'vendor');
    assert.deepEqual(existsSync(vend) ? readdirSync(vend).filter((k) => k.startsWith('stb-')) : [], [],
      'a package archive answered first, so the build must not have written the cache');
    const appeared1 = readdirSync(STB_DIR).filter((f) => !pkgBefore.includes(f));
    assert.deepEqual(appeared1, [], `the build wrote into the package directory: ${appeared1.join(', ')}`);
  }

  // Direction 2, always: with no package archive the build produces both ABIs into the cache, and
  // still writes nothing into the package directory. Per ABI, and the cache key is a hash of the
  // build script and the sources, so it is read from the directory rather than written down here.
  withoutPackageArchives(() => {
    const before = readdirSync(STB_DIR).sort();
    const b = buildApk(join(d, 'cached'));
    assert.equal(b.status, 0, b.stdout + b.stderr);
    assert.match(b.stdout, /apk built: .*dev\.ruu\.image-debug\.apk/);
    const vend = join(cache, 'vendor');
    const stbKeys = existsSync(vend) ? readdirSync(vend).filter((k) => k.startsWith('stb-')) : [];
    assert.equal(stbKeys.length, 1, `expected one stb cache key, got ${stbKeys.join(', ') || 'none'}`);
    for (const abi of ['android-arm64', 'android-x86_64']) {
      const a = join(vend, stbKeys[0], `libstb-${abi}.a`);
      assert.ok(existsSync(a), `libstb-${abi}.a was built into the cache`);
      assert.ok(statSync(a).size > 4096, `libstb-${abi}.a is too small to be the archive`);
    }
    const appeared2 = readdirSync(STB_DIR).filter((f) => !before.includes(f));
    assert.deepEqual(appeared2, [], `the build wrote into the package directory: ${appeared2.join(', ')}`);
  });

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
  // A package archive answers before the cache - stbLink's documented order - so a test about what
  // the cache supplies is only meaningful with the package archives out of the way, and the
  // poisoned-cache half below can only fail on this side of the order.
  withoutPackageArchives(() => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-stbprov-'));
  try {
    const cache = join(d, 'cache');
    const env = { ...process.env, RUU_CACHE_DIR: cache, TMPDIR: d, HOME: join(d, 'home'), XDG_CACHE_HOME: join(d, 'home', '.cache') };
    mkdirSync(join(d, 'home'), { recursive: true });
    const build = (out) => spawnSync('node', [ruu, 'build', 'android', join(root, 'examples/android-image/main.ruu'), '--package=dev.ruu.image', '--name=RuuImage', '--type=debug-apk', `--out=${out}`], { env, encoding: 'utf8' });
    const first = build(join(d, 'one'));
    assert.equal(first.status, 0, first.stdout + first.stderr);
    const key = readdirSync(join(cache, 'vendor')).find((k) => k.startsWith('stb-'));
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
});
