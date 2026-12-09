// The repaint-on-wake path in ruu_gfx_sleep: when a blit, a bring-up or a swap fails, the window is
// still blank, so the generation must stay unshown and the next sleep must try again - but a retry
// that never gives up stops a program that only paints on change from ever getting on with its work.
// So: bounded, terminating, and loud when it gives up.
//
// The block is taken out of compiler/backend/llvm.js and compiled here against stubs, so this runs the
// code that ships rather than a copy that can drift. The stubs make each step fail on demand and count
// how often it was called; the assertions are about those counts, not about the shape of the source.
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
  return 0;
}
`;

test('a failed repaint retries a bounded number of times, then says so and stops', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-repaint-'));
  const c = join(dir, 'harness.c');
  const exe = join(dir, 'harness');
  writeFileSync(c, PREAMBLE + repaintBlock() + MAIN);
  // _POSIX_C_SOURCE is what gives the harness struct timespec and nanosleep: the block calls them.
  execFileSync('cc', ['-std=c99', '-D_POSIX_C_SOURCE=200809L', '-O0', '-o', exe, c], { stdio: 'pipe' });
  const out = execFileSync(exe, { encoding: 'utf8' });
  const line = (name) => {
    const l = out.split('\n').find((x) => x.startsWith(`${name} `));
    assert.ok(l, `no ${name} line in:\n${out}`);
    return Object.fromEntries(l.split(' ').slice(1).map((kv) => kv.split('=')));
  };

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
});
