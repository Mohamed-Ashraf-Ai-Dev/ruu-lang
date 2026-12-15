// The repaint-on-wake path in ruu_gfx_sleep: when a blit, a bring-up or a swap fails, the window is
// still blank, so the generation must stay unshown and the next sleep must try again - but a retry
// that never gives up stops a program that only paints on change from ever getting on with its work.
// So: bounded, terminating, and loud when it gives up.
//
// The block is taken out of compiler/backend/llvm.js and compiled here against stubs, so this runs the
// code that ships rather than a copy that can drift. The stubs make each step fail on demand and count
// how often it was called; the assertions are about those counts, not about the shape of the source.
//
// WHICH OF THESE TWO ASSERTIONS IS THE ONE THAT BITES: only the second. Measured on 13 Dec by
// reverting 720d831's compiler/backend/llvm.js change and running this file unchanged - the first
// test ("retries a bounded number of times") still passes, because the bounded retry already existed
// before that commit; the second ("a Surface that never arrives is said once, and the frame is still
// presented if one comes") fails, expecting '1'. So citing this file as proof of the held-frame fix
// means citing the second test. The first one guards against a retry that never gives up, which is a
// different defect that was already fixed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const llvmPath = join(root, 'compiler/backend/llvm.js');

const START = '// A repaint that fails must not mark the window as shown.';
const FN = 'void ruu_gfx_sleep(int64_t ms) {';

function repaintBlock() {
  const src = readFileSync(llvmPath, 'utf8');
  const a = src.indexOf(START);
  const b = src.indexOf(FN);
  assert.ok(a > 0, `llvm.js no longer has the repaint block at "${START}"`);
  assert.ok(b > a, 'llvm.js no longer has ruu_gfx_sleep after that block');
  const end = src.indexOf('\n}\n', b);
  assert.ok(end > b, 'could not find the end of ruu_gfx_sleep');
  return src.slice(a, end + 3);
}

const PREAMBLE = `
#include <stdint.h>
#include <stdio.h>
#include <time.h>
static int64_t g_blit_last_ok = 1, g_blit_last_x, g_blit_last_y, g_blit_last_w = 10, g_blit_last_h = 10;
static int64_t g_gfx_gen = 1, g_gfx_shown_gen = 0;
static void* g_gfx_win = (void*)1;
static void* g_gfx_surf = 0;
static int blit_ok = 1, bringup_ok = 1, swap_ok = 1;
static int blit_calls = 0, swap_calls = 0, bringup_calls = 0, log_lines = 0;
static void ruu_gfx_sync(void) { }
static int ruu_gfx_egl_up(void) { bringup_calls++; return bringup_ok; }
static int64_t ruu_gfx_blit_rect(int64_t x, int64_t y, int64_t w, int64_t h) {
  (void)x; (void)y; (void)w; (void)h; blit_calls++; return blit_ok;
}
static void ruu_gfx_swap(void) { swap_calls++; if (swap_ok) g_gfx_shown_gen = g_gfx_gen; }
static void __android_log_write(int prio, const char* tag, const char* msg) {
  (void)prio; (void)tag; log_lines++; printf("LOG %s\\n", msg);
}
static void reset(void) {
  blit_ok = bringup_ok = swap_ok = 1;
  blit_calls = swap_calls = bringup_calls = log_lines = 0;
  g_gfx_shown_gen = 0;
}
/* A new window: the call counters start at zero and the surface generation moves, which is what
   gives the retry budget a fresh start inside the block. */
static void next_window(void) { reset(); g_gfx_gen++; }
`;

const MAIN = `
int main(void) {
  /* 1. the blit fails every time: bounded attempts, one line, no swap, generation stays unshown */
  next_window(); blit_ok = 0;
  for (int i = 0; i < 10; i++) ruu_gfx_sleep(0);
  printf("blitfail blit=%d swap=%d logs=%d shown=%lld gen=%lld\\n", blit_calls, swap_calls, log_lines, (long long)g_gfx_shown_gen, (long long)g_gfx_gen);

  /* 2. a new window gets a fresh budget, and a working blit repaints it */
  next_window();
  ruu_gfx_sleep(0);
  printf("newgen blit=%d swap=%d logs=%d shown=%lld gen=%lld\\n", blit_calls, swap_calls, log_lines, (long long)g_gfx_shown_gen, (long long)g_gfx_gen);

  /* 3. the EGL surface never comes up */
  next_window(); bringup_ok = 0;
  for (int i = 0; i < 10; i++) ruu_gfx_sleep(0);
  printf("bringupfail bringup=%d blit=%d swap=%d logs=%d\\n", bringup_calls, blit_calls, swap_calls, log_lines);

  /* 4. the blit works and the swap fails: still unshown, still bounded, still one line */
  next_window(); swap_ok = 0;
  for (int i = 0; i < 10; i++) ruu_gfx_sleep(0);
  printf("swapfail blit=%d swap=%d logs=%d shown=%lld\\n", blit_calls, swap_calls, log_lines, (long long)g_gfx_shown_gen);

  /* 5. the surface has not been attached yet: the frame is held, nothing is attempted, nothing is
     given up on - and the moment the window exists the held frame is presented, once. This is the
     startup race a program that draws exactly once used to lose: blit and swap both ran before
     surfaceCreated, both failed, and the frame was gone for good. */
  next_window(); g_gfx_win = 0;
  for (int i = 0; i < 10; i++) ruu_gfx_sleep(0);
  printf("nowindow blit=%d swap=%d bringup=%d logs=%d\\n", blit_calls, swap_calls, bringup_calls, log_lines);
  g_gfx_win = (void*)1;
  ruu_gfx_sleep(0);
  printf("windowup blit=%d swap=%d logs=%d shown=%lld gen=%lld\\n", blit_calls, swap_calls, log_lines, (long long)g_gfx_shown_gen, (long long)g_gfx_gen);
  ruu_gfx_sleep(0);
  printf("afterfirst blit=%d swap=%d\\n", blit_calls, swap_calls);

  /* 6. a second Surface arrives - the rotation case: the held canvas is presented on the new window
     too, because it is the same call that rescues a frame drawn before the first Surface */
  next_window();
  ruu_gfx_sleep(0);
  printf("rotation blit=%d swap=%d shown=%lld gen=%lld\\n", blit_calls, swap_calls, (long long)g_gfx_shown_gen, (long long)g_gfx_gen);
  return 0;
}
`;

// A Surface that never arrives: the hold must not be a silent wait. Compiled with a 1 ms bound so
// the test reaches it without waiting, which is the only thing the bound's value changes.
const MAIN_NOSURFACE = `
int main(void) {
  g_gfx_win = 0;
  for (int i = 0; i < 3; i++) ruu_gfx_sleep(1);
  printf("waiting logs=%d blit=%d swap=%d bringup=%d\\n", log_lines, blit_calls, swap_calls, bringup_calls);
  g_gfx_win = (void*)1;
  ruu_gfx_sleep(0);
  printf("arrived blit=%d swap=%d shown=%lld gen=%lld\\n", blit_calls, swap_calls, (long long)g_gfx_shown_gen, (long long)g_gfx_gen);
  return 0;
}
`;

// _POSIX_C_SOURCE is what gives the harness struct timespec and nanosleep: the block calls them.
function runHarness(mainSrc, defines = []) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-repaint-'));
  const c = join(dir, 'harness.c');
  const exe = join(dir, 'harness');
  writeFileSync(c, PREAMBLE + repaintBlock() + mainSrc);
  execFileSync('cc', ['-std=c99', '-D_POSIX_C_SOURCE=200809L', ...defines, '-O0', '-o', exe, c], { stdio: 'pipe' });
  const out = execFileSync(exe, { encoding: 'utf8' });
  return (name) => {
    const l = out.split('\n').find((x) => x.startsWith(`${name} `));
    assert.ok(l, `no ${name} line in:\n${out}`);
    return Object.fromEntries(l.split(' ').slice(1).map((kv) => kv.split('=')));
  };
}

test('a failed repaint retries a bounded number of times, then says so and stops', () => {
  const line = runHarness(MAIN);

  const blitfail = line('blitfail');
  assert.equal(blitfail.blit, '3', 'ten sleeps with a failing blit must attempt three times, not ten');
  assert.equal(blitfail.swap, '0', 'nothing may present when the blit failed');
  assert.equal(blitfail.logs, '1', 'the give-up must be logged exactly once');
  assert.equal(blitfail.shown, '0', 'a failed blit must not mark the window as shown');

  const newgen = line('newgen');
  assert.equal(newgen.blit, '1', 'a new window must get a fresh attempt');
  assert.equal(newgen.swap, '1', 'a working blit must present once');
  assert.equal(newgen.logs, '0', 'a successful repaint must not log a give-up');
  assert.equal(newgen.shown, newgen.gen, 'a successful repaint must mark the window shown');

  const bringupfail = line('bringupfail');
  assert.equal(bringupfail.bringup, '3', 'a failing bring-up must be attempted three times, not ten');
  assert.equal(bringupfail.blit, '0', 'no blit without a surface');
  assert.equal(bringupfail.swap, '0', 'no swap without a surface');
  assert.equal(bringupfail.logs, '1', 'the give-up must be logged exactly once');

  const swapfail = line('swapfail');
  assert.equal(swapfail.blit, '3', 'a failing swap must be bounded too, not retried on every sleep');
  assert.equal(swapfail.swap, '3', 'three attempts means three swap attempts');
  assert.equal(swapfail.logs, '1', 'a failing swap must log the give-up exactly once');
  assert.equal(swapfail.shown, '0', 'a swap that did not display must not mark the window shown');

  const nowindow = line('nowindow');
  assert.equal(nowindow.blit, '0', 'no window yet is not a failure: nothing to blit into');
  assert.equal(nowindow.swap, '0', 'no window yet means nothing can present');
  assert.equal(nowindow.bringup, '0', 'no window yet must not spend an EGL bring-up attempt');
  assert.equal(nowindow.logs, '0', 'waiting for the surface must never log a give-up');

  const windowup = line('windowup');
  assert.equal(windowup.blit, '1', 'the held frame must blit once the window exists');
  assert.equal(windowup.swap, '1', 'the held frame must present once the window exists');
  assert.equal(windowup.logs, '0', 'presenting a held frame is not a give-up');
  assert.equal(windowup.shown, windowup.gen, 'the held frame must mark the window shown');

  const afterfirst = line('afterfirst');
  assert.equal(afterfirst.blit, windowup.blit, 'a presented frame is not presented again on every sleep');
  assert.equal(afterfirst.swap, windowup.swap, 'a presented frame is not swapped again on every sleep');

  const rotation = line('rotation');
  assert.equal(rotation.blit, '1', 'a new Surface must get the held canvas again');
  assert.equal(rotation.swap, '1', 'a new Surface must present the held canvas again');
  assert.equal(rotation.shown, rotation.gen, 'the repaint on the new Surface must mark it shown');
});

test('a Surface that never arrives is said once, and the frame is still presented if one comes', () => {
  const line = runHarness(MAIN_NOSURFACE, ['-DRUU_GFX_NO_SURFACE_MS=1']);
  const waiting = line('waiting');
  assert.equal(waiting.logs, '1', 'a wait that passes the bound must say so, exactly once');
  assert.equal(waiting.blit, '0', 'no window yet: still nothing to blit into');
  assert.equal(waiting.swap, '0', 'no window yet: still nothing can present');
  assert.equal(waiting.bringup, '0', 'no window yet: still no EGL attempt spent');
  const arrived = line('arrived');
  assert.equal(arrived.blit, '1', 'a Surface that arrives after the line must still get the held frame');
  assert.equal(arrived.swap, '1', 'a Surface that arrives after the line must still present it');
  assert.equal(arrived.shown, arrived.gen, 'and must mark that window shown');
});
