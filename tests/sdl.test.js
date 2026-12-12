// sdl:: (import sdl): the vendored SDL3, host only.
//
// What this file is for, in order of what it would catch:
//   - the archive links and the module reaches it: the example builds through the llvm backend and
//     prints the driver line. A vendor tree with no consumer, or a module wired to a native that no
//     archive provides, fails here rather than in a week.
//   - the driver column is real: four drivers compiled in (x11, offscreen, dummy, evdev), and with
//     SDL_VIDEODRIVER=offscreen SDL_Init succeeds and SDL_GetCurrentVideoDriver answers "offscreen".
//     The x11 driver is present in the list and NOT initialised - there is no X server here - so the
//     window path stays a documented gap rather than a claim this test could make.
//   - the failure is the honest one: with no driver named and no display, the program exits 1 with
//     sdl::init_failed and SDL's own message.
//   - the other backends refuse instead of pretending: the interpreter answers with a located error
//     naming sdl::unsupported_backend.
//
// It does not test Android or wasm, because the vendor has no configuration for either: SDL3's
// browser target is Emscripten rather than wasi, and its Android build expects the NDK.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const example = new URL('../examples/sdl/drivers.ruu', import.meta.url).pathname;
const hasArchive = (() => {
  try { return llvmInternals.sdl3Link(null, null).length > 0; } catch { return false; }
})();

test('sdl: the example prints the driver line, and offscreen is a real initialise', { skip: !ZIG ? 'needs RUU_ZIG' : (!hasArchive ? 'no SDL3 archive: build it with `sh compiler/backend/vendor/sdl3/build.sh` (needs zig)' : false) }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-sdl-'));
  try {
    const b = spawnSync(process.execPath, [ruu, 'build', example, '--backend=llvm', `--out=${dir}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
    assert.equal(b.status, 0, b.stderr || b.stdout);
    const run = spawnSync(join(dir, 'program'), [], { encoding: 'utf8', env: { ...process.env, SDL_VIDEODRIVER: 'offscreen' } });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /video drivers compiled in: 4/);
    for (const d of ['x11', 'offscreen', 'dummy', 'evdev']) assert.match(run.stdout, new RegExp(`  ${d}`));
    assert.match(run.stdout, /current video driver: offscreen/);
    assert.match(run.stdout, /version: 3\.4\.22/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('sdl: with no driver and no display the failure is SDL\'s own sentence', { skip: !ZIG ? 'needs RUU_ZIG' : (!hasArchive ? 'no SDL3 archive: build it with `sh compiler/backend/vendor/sdl3/build.sh` (needs zig)' : false) }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-sdl-'));
  try {
    const b = spawnSync(process.execPath, [ruu, 'build', example, '--backend=llvm', `--out=${dir}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
    assert.equal(b.status, 0, b.stderr || b.stdout);
    const env = { ...process.env };
    delete env.SDL_VIDEODRIVER;
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    const run = spawnSync(join(dir, 'program'), [], { encoding: 'utf8', env });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /sdl::init_failed: No available video device/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('sdl: the interpreter refuses with a located error naming the code', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', example], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG ?? '' } });
  assert.notEqual(r.status, 0, 'the interpreter has no SDL, so it must not succeed');
  assert.match(r.stderr, /sdl::unsupported_backend/);
  assert.match(r.stderr, /sdl\.ruu:\d+:\d+/, 'the error points at the line in sdl.ruu');
});

// The window proof. It needs a display, and the honest one available here is Xvfb: a real X server
// with no window manager. The assertion is the evidence - every pixel of a 320x200 window read back
// through SDL's own surface and compared with the pattern the program intended - and the PPM the
// program writes is what a person looks at to believe it.
//
// A machine without xvfb-run is a FAILURE, not a skip. A skip would make this proof a line in
// tests/skip-allowlist.txt rather than a test, and the day an image drops xvfb we would get a green
// that had quietly stopped testing the window - the one outcome worse than a red. The failure names
// the missing capability and how to install it, so the message says what was lost.
const xvfb = (() => { try { return spawnSync('which', ['xvfb-run'], { encoding: 'utf8' }).stdout.trim() || null; } catch { return null; } })();

test('sdl: a window is drawn, every pixel reads back, and the loop quits on a pushed event', { skip: !ZIG ? 'needs RUU_ZIG' : (!hasArchive ? 'needs the archive' : false) }, () => {
  assert.ok(xvfb, 'xvfb-run is not on PATH, so this proof cannot run: the window is drawn into a real X server and every pixel is read back, and there is no honest way to do that without one. Install it (apt-get install -y xvfb) on this machine or on the runner image. This is a failure rather than a skip on purpose - a skipped proof is a green that stopped testing the window.');
  const dir = mkdtempSync(join(tmpdir(), 'ruu-sdlwin-'));
  try {
    const b = spawnSync(process.execPath, [ruu, 'build', new URL('../examples/sdl/window.ruu', import.meta.url).pathname, '--backend=llvm', `--out=${dir}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
    assert.equal(b.status, 0, b.stderr || b.stdout);
    const run = spawnSync(xvfb, ['-a', join(dir, 'program')], { encoding: 'utf8', cwd: dir, timeout: 120000 });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.match(run.stdout, /driver x11/, 'the x11 driver is the one that ran');
    assert.match(run.stdout, /pixels 64000/);
    assert.match(run.stdout, /mismatches 0/, 'every pixel read back as the pattern the program drew');
    assert.match(run.stdout, /quit after events \d+/, 'the event loop terminated on the pushed quit');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
