// THE EGL CONTEXT IS NEVER RELEASED BEFORE ITS REPLACEMENT IS CURRENT.
//
// What the device did, on the emulator at 2077bd1a, when the harness resized the surface:
//   21:59:51.508  8235 8262 E libEGL : call to OpenGL ES API with no current context (logged once per thread)
//   21:59:51.662  8235 8262 F libc   : exiting due to SIG_DFL handler for signal 11
//   21:59:51.789   276  276 I Zygote : Process 8235 exited due to signal 6 (Aborted)
// Same tid, the render thread, 154 ms apart. ruu_gfx_sync released the context with
// eglMakeCurrent(dpy, 0, 0, 0), destroyed the surface and only then installed the new window, so
// between that release and the next successful bring-up the thread that draws had no context - and
// an app whose surface is resized is an app that is still drawing.
//
// THIS IS A SOURCE CHECK AND IT SAYS SO. The host shim has no EGL: tests/gfx_surface_gen.test.js can
// drive ruu_gfx_set_surface on the host, but nothing on the host can call eglMakeCurrent, so no host
// test can reproduce the fault. What can be pinned is the shape that made it possible, and that shape
// is exactly what a future edit would restore: a release in the sync path, or a destroy that runs
// before a make-current. The device remains the witness for the crash itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');

// The body of a C function, from its signature to the first line that is a closing brace at column 0.
function cbody(sig) {
  const at = src.indexOf(sig);
  assert.ok(at > 0, `${sig} is not in the runtime source; this test pins a function that must exist`);
  const end = src.indexOf('\n}\n', at);
  assert.ok(end > at, `${sig} has no end`);
  return src.slice(at, end);
}

test('the surface sync records the new window and touches no EGL', () => {
  const sync = cbody('static void ruu_gfx_sync(void) {');
  assert.ok(!/eglMakeCurrent/.test(sync), 'ruu_gfx_sync calls eglMakeCurrent: releasing the context there is what left the render thread with no context while it was still drawing');
  assert.ok(!/eglDestroySurface/.test(sync), 'ruu_gfx_sync calls eglDestroySurface: the old surface must be destroyed only after its replacement is current');
  assert.ok(/g_gfx_new_win/.test(sync), 'ruu_gfx_sync does not record the new window: the switch has to happen somewhere, and this is where the window arrives');
});

test('the replacement is created, made current, and only then is the old one destroyed', () => {
  const up = cbody('static int ruu_gfx_egl_up(void) {');
  const guard = up.indexOf('if (eglMakeCurrent(');
  assert.ok(guard > 0, 'ruu_gfx_egl_up makes no context current');
  const destroyOld = up.indexOf('eglDestroySurface(g_gfx_dpy, g_gfx_surf)');
  assert.ok(destroyOld > 0, 'ruu_gfx_egl_up never destroys the surface it replaces: the switch would leak one surface per resize');
  assert.equal(up.split('eglDestroySurface(g_gfx_dpy, g_gfx_surf)').length - 1, 1,
    'the surface being replaced is destroyed in more than one place: a failure path that destroys the CURRENT surface is the old shape, and it is what left the thread with no context');
  assert.ok(guard < destroyOld, 'the old surface is destroyed before the replacement is made current');
  // A failed make-current must throw away the REPLACEMENT and leave the current one alone.
  const destroyNew = up.indexOf('eglDestroySurface(g_gfx_dpy, ns)');
  assert.ok(destroyNew > 0, 'a failed make-current does not release the replacement surface it just created');
  assert.ok(destroyNew < destroyOld, 'the failure path does not clean up the replacement before the switch completes');
});

test('the size a program lays out from is the window\'s, not the EGL surface\'s', () => {
  const w = cbody('int64_t ruu_gfx_width(void) {');
  const h = cbody('int64_t ruu_gfx_height(void) {');
  assert.ok(/g_win_w/.test(w), 'ruu_gfx_width answers from the EGL surface only: that value is written by a successful bring-up, so it is stale exactly when the surface is down and the app needs to re-lay out');
  assert.ok(/g_win_h/.test(h), 'ruu_gfx_height answers from the EGL surface only: same');
  const set = cbody('void ruu_gfx_set_surface(void* env, void* surf) {');
  assert.ok(/ANativeWindow_getWidth/.test(set), 'the window size is not read when the Surface arrives, so nothing knows the new size before EGL comes up');
});

test('a bring-up that fails says which failure it was', () => {
  const up = cbody('static int ruu_gfx_egl_up(void) {');
  assert.ok(/g_gfx_up_why = "no window yet"/.test(up), 'the no-window case returns 0 without naming itself: it is the case the emulator run of 25 December was misread as a refused window');
  assert.ok(/g_gfx_up_why = "eglCreateWindowSurface refused the window"/.test(up), 'a refused window does not name itself');
  const swap = cbody('int64_t ruu_gfx_swap(void) {');
  assert.ok(/no EGL surface, so nothing can be displayed \(%s\)/.test(swap), 'the swap message still says "bring-up failed" without the reason, which is one message for three failures');
});
