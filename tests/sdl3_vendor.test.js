// compiler/backend/vendor/sdl3: the source list and the config header have to agree.
//
// A vendored subset is a hardcoded list, and a hardcoded list is exactly how a green build stops
// meaning anything: a file that goes missing makes a shorter archive that still links, and a config
// header that claims a subsystem whose sources are not compiled changes behaviour with no error at
// all. This file checks the two things that can be checked without zig:
//
//   1. every file sources.txt names is in the tree (the same check build.sh makes, so it fails in CI
//      before someone waits three minutes for a link that would have succeeded wrongly);
//   2. the config header and the list agree IN BOTH DIRECTIONS: a video driver the header enables
//      whose sources are not in the list, and a driver whose sources are in the list but whose
//      define is missing from the header (dead code that ships in the archive).
//
// What it does not do is build. The archive is built by build.sh with zig, and the runtime proof
// (four drivers compiled in, offscreen naming itself) is a run, not an assertion here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const VENDOR = fileURLToPath(new URL('../compiler/backend/vendor/sdl3/', import.meta.url));
const list = readFileSync(VENDOR + 'sources.txt', 'utf8').split('\n').filter((l) => l.trim());
const config = readFileSync(VENDOR + 'config/SDL_build_config.h', 'utf8');

// A #define is "on" whether it is `#define X 1` or `#define X "libX11.so.6"`.
function defined(name) {
  return new RegExp(`^#define[ \\t]+${name}([ \\t]|$)`, 'm').test(config);
}


// The driver names the header switches on, taken from the header itself rather than from a list in
// this file: the modifiers (DYNAMIC, XCURSOR, XDBE, XINPUT2, XFIXES, XRANDR, XSCRNSAVER, XSHAPE,
// XSYNC, XTEST, HAS_XKBLIB, SUPPORTS_GENERIC_EVENTS) qualify a driver, they are not one.
// A modifier always trails a driver name (X11_DYNAMIC, X11_DYNAMIC_XRANDR, X11_HAS_XKBLIB), so the
// test is on the tail, not the whole name.
const MODIFIERS = /_(DYNAMIC|XCURSOR|XDBE|XINPUT2|XFIXES|XRANDR|XSCRNSAVER|XSHAPE|XSYNC|XTEST|HAS_XKBLIB|SUPPORTS_GENERIC_EVENTS)(_[A-Z0-9_]+)*$/;
function enabledDrivers() {
  const out = [];
  for (const m of config.matchAll(/^#define[ \t]+SDL_VIDEO_DRIVER_([A-Z0-9_]+)(?:[ \t]|$)/gm)) {
    const name = m[1];
    if (MODIFIERS.test(name)) continue;
    out.push(name.toLowerCase());
  }
  return out;
}

// Every driver the header can switch on, and the source that makes it real. SDL's own CMake builds
// these files only when the matching define is set, so the pairing is SDL's, not ours.
const DRIVERS = [
  ['SDL_VIDEO_DRIVER_X11', 'src/video/x11/SDL_x11video.c'],
  ['SDL_VIDEO_DRIVER_OFFSCREEN', 'src/video/offscreen/SDL_offscreenvideo.c'],
  ['SDL_VIDEO_DRIVER_DUMMY', 'src/video/dummy/SDL_nullvideo.c'],
];

test('every file the source list names is in the tree', () => {
  const missing = list.filter((f) => !existsSync(VENDOR + f));
  assert.deepEqual(missing, [], `sources.txt names files that are not in the tree:\n  ${missing.join('\n  ')}`);
});

test('the source list is not empty and has no duplicates', () => {
  assert.ok(list.length > 100, `only ${list.length} sources listed`);
  const seen = new Set();
  const dupes = list.filter((f) => (seen.has(f) ? true : (seen.add(f), false)));
  assert.deepEqual(dupes, []);
});

test('a driver the header enables has its source in the list', () => {
  // The table above is the precise half; this is the half that catches a driver nobody thought to
  // add to it. Any SDL_VIDEO_DRIVER_<name> the header switches on has to have files in the list
  // under SDL's own directory for it, src/video/<name>/.
  const bad = enabledDrivers().filter((name) => !list.some((f) => f.startsWith(`src/video/${name}/`))).map((name) => `SDL_VIDEO_DRIVER_${name.toUpperCase()} is defined but src/video/${name}/ has no file in sources.txt`);
  assert.deepEqual(bad, [], `the header enables a driver the archive cannot contain:\n  ${bad.join('\n  ')}`);
});

test('a driver whose source is compiled has its define in the header', () => {
  // The other direction: the file is in the list, so the object ships, but SDL only reaches it when
  // the define is set. Without the define the code is dead weight that a reader would take for a
  // working driver.
  const bad = DRIVERS.filter(([def, src]) => !defined(def) && list.includes(src)).map(([def, src]) => `${src} is compiled but ${def} is not defined`);
  assert.deepEqual(bad, [], `the archive contains a driver the header never switches on:\n  ${bad.join('\n  ')}`);
  // And the same sweep from the list side: a src/video/<name>/ directory in the list whose define
  // is off. yuv2rgb is a colour converter, not a driver.
  const dirs = [...new Set(list.filter((f) => /^src\/video\/[^/]+\//.test(f)).map((f) => f.split('/')[2]))].filter((d) => d !== 'yuv2rgb');
  const off = dirs.filter((d) => !defined(`SDL_VIDEO_DRIVER_${d.toUpperCase()}`));
  assert.deepEqual(off, [], `sources.txt compiles a driver directory the header never enables:\n  ${off.join('\n  ')}`);
});

test('the subsystems the README says are off are actually off', () => {
  // These are the ones a reader would most reasonably expect to find in an SDL build, so the header
  // and the README have to agree about them. Audio and render are the two that would quietly change
  // what a program can do.
  for (const def of ['SDL_AUDIO', 'SDL_RENDER', 'SDL_GPU', 'SDL_CAMERA', 'SDL_JOYSTICK', 'SDL_VIDEO_DRIVER_WAYLAND', 'SDL_VIDEO_DRIVER_KMSDRM']) {
    assert.equal(defined(def), false, `${def} is defined: the README says this build does not include it`);
  }
});

test('the X11 driver is the dynamically loaded one', () => {
  // The claim that matters for a static archive: X11 arrives through dlopen, so no Xlib symbol is
  // resolved at link time. A build that quietly linked libX11 would need -lX11 at every link site.
  assert.equal(defined('SDL_VIDEO_DRIVER_X11_DYNAMIC'), true);
  assert.match(config, /#define\s+SDL_VIDEO_DRIVER_X11_DYNAMIC\s+"libX11\.so\.6"/);
  assert.equal(defined('SDL_VIDEO_DRIVER_X11_HAS_XKBLIB'), true);
});
