// The surface handover, as the wrapper sees it. Three behaviours meet in ruu_gfx_sync and they are
// one sequence: the presented-frame count is reset when a window arrives (the launch cover has to
// come back down over a surface nothing has been drawn on), the frame the program already drew is
// presented on that window (a draw-once app must not go blank after a recreate), and the wrapper is
// told the handover is finished only when the frame is really on the screen (Android frees the
// window the moment the acknowledgement says so).
//
// The functions are taken out of compiler/backend/llvm.js and compiled here against stubs, so this
// runs the code that ships. The acknowledgement is sampled at every point inside the handover where
// a wrapper thread could observe it - the gap right after the pending flag clears, the surface
// install, the presentation's own entry, the blit and the swap - because the defect this guards
// against lives in that gap, not in the swap alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const llvmPath = join(root, 'compiler/backend/llvm.js');

function slice(src, startNeedle, fnNeedle) {
  const a = src.indexOf(startNeedle);
  assert.ok(a > 0, `llvm.js no longer has "${startNeedle}"`);
  const b = src.indexOf(fnNeedle, a);
  assert.ok(b > a, `llvm.js no longer has "${fnNeedle}" after it`);
  const end = src.indexOf('\n}\n', b);
  assert.ok(end > b, `could not find the end of "${fnNeedle}"`);
  return src.slice(a, end + 3);
}

function handoverBlock() {
  const src = readFileSync(llvmPath, 'utf8');
  const sync = slice(src, 'static int g_gfx_lock = 0;', 'static void ruu_gfx_sync(void) {');
  const pa = src.indexOf('static void ruu_gfx_present_pending(void) {');
  assert.ok(pa > 0, 'llvm.js no longer defines ruu_gfx_present_pending');
  const pend = src.indexOf('\n}\n', pa);
  assert.ok(pend > pa, 'could not find the end of ruu_gfx_present_pending');
  const present = src.slice(pa, pend + 3);
  assert.ok(sync.includes('ruu_gfx_surface_ack'), 'the ack is no longer beside the surface state');
  assert.ok(sync.includes('g_gfx_busy'), 'the ack no longer knows a handover is in flight');
  assert.ok(present.includes('g_no_surface_wait_ms'), 'the present path no longer counts the wait');
  return sync + '\n' + present;
}

const PREAMBLE = `
#include <stdint.h>
#include <stdio.h>
#include <time.h>
typedef struct ANativeWindow ANativeWindow;
/* state the extracted functions read but do not define */
static void* g_gfx_pend_win = 0;
static int g_gfx_pend = 0;
static int64_t g_gfx_gen = 0;
static void* g_gfx_win = 0;
static void* g_gfx_surf = 0;
static void* g_gfx_dpy = 0;
static int64_t g_repaint_gen = -1;
static int g_repaint_tries = 0, g_repaint_gave_up = 0;
static long long g_no_surface_wait_ms = 0;
static int g_no_surface_said = 0;
#define RUU_GFX_REPAINT_TRIES 3
#define RUU_GFX_NO_SURFACE_MS 30000
/* what the extracted code calls: declared here, defined after it so the stubs can see its state */
static int64_t ruu_gfx_blit_rect(int64_t x, int64_t y, int64_t w, int64_t h);
static void ruu_gfx_swap(void);
static int ruu_gfx_egl_up(void);
static void ruu_gfx_repaint_give_up(const char* why);
static void __android_log_write(int p, const char* t, const char* m);
static void ruu_step(const char* s);
static void ANativeWindow_release(ANativeWindow* w);
static ANativeWindow* ANativeWindow_fromSurface(void* env, void* surf);
static int eglMakeCurrent(void* d, void* a, void* b, void* c);
static int eglDestroySurface(void* d, void* s);
`;

const STUBS = `
static int blit_calls = 0, swap_calls = 0, log_lines = 0;
static int blit_ok = 1, bringup_ok = 1, swap_ok = 1;
/* the wrapper's own question, asked at every point inside the handover where it could ask it */
static const char* sample_where[32];
static int sample_ack[32];
static int sample_n = 0;
static void sample(const char* where) {
  if (sample_n < 32) { sample_where[sample_n] = where; sample_ack[sample_n] = (int)ruu_gfx_surface_ack(); sample_n++; }
}
static void ruu_gfx_repaint_give_up(const char* why) { (void)why; g_repaint_gave_up = 1; }
static void ruu_gfx_swap(void) {
  swap_calls++;
  sample("swap");
  if (swap_ok) { g_gfx_shown_gen = g_gfx_gen; g_frames_presented += 1; }
}
static int inject_next_surface = 0;
static int64_t ruu_gfx_blit_rect(int64_t x, int64_t y, int64_t w, int64_t h) {
  /* the real one's first statement is sync, which is what makes the reentry possible */
  if (inject_next_surface) { inject_next_surface = 0; ruu_gfx_set_surface((void*)0, (void*)0x7000); }
  ruu_gfx_sync();
  blit_calls++;
  sample("blit");
  /* the real one records the request BEFORE it needs a window, and that is the whole point */
  g_blit_last_ok = 1; g_blit_last_x = x; g_blit_last_y = y; g_blit_last_w = w; g_blit_last_h = h;
  if (!g_gfx_win && !bringup_ok) return 0;
  return blit_ok;
}
static int ruu_gfx_egl_up(void) { sample("present-entry"); return bringup_ok; }
static void __android_log_write(int p, const char* t, const char* m) { (void)p; (void)t; log_lines++; printf("LOG %s\\n", m); }
static void ruu_step(const char* s) { (void)s; sample("after-pend-clear"); }
static void ANativeWindow_release(ANativeWindow* w) { (void)w; sample("install"); }
static ANativeWindow* ANativeWindow_fromSurface(void* env, void* surf) { (void)env; return (ANativeWindow*)surf; }
static int eglMakeCurrent(void* d, void* a, void* b, void* c) { (void)d; (void)a; (void)b; (void)c; sample("install"); return 1; }
static int eglDestroySurface(void* d, void* s) { (void)d; (void)s; return 1; }
static void reset(void) {
  blit_ok = bringup_ok = swap_ok = 1;
  blit_calls = swap_calls = log_lines = 0;
  sample_n = 0;
  g_repaint_gen = -1; g_repaint_tries = 0; g_repaint_gave_up = 0;
}
static void report(const char* tag) {
  int ones = 0;
  printf("%s samples:%d", tag, sample_n);
  for (int i = 0; i < sample_n; i++) { printf(" %s:%d", sample_where[i], sample_ack[i]); if (sample_ack[i]) ones++; }
  printf(" ones:%d\\n", ones);
}
`;

const MAIN = `
int main(void) {
  /* 1. A DRAW BEFORE THE SURFACE IS HELD, NOT DROPPED. */
  reset();
  ruu_gfx_blit_rect(0, 0, 10, 10);
  printf("held presented:%lld blits:%d swaps:%d\\n", (long long)g_frames_presented, blit_calls, swap_calls);
  reset();
  ruu_gfx_set_surface((void*)0, (void*)0x1000);
  ruu_gfx_sync();
  report("handover-samples");
  printf("arrived presented:%lld blits:%d swaps:%d after:%d\\n", (long long)g_frames_presented, blit_calls, swap_calls, (int)ruu_gfx_surface_ack());
  /* 2. presented once, not on every call */
  ruu_gfx_sync();
  printf("again presented:%lld swaps:%d\\n", (long long)g_frames_presented, swap_calls);
  /* 3. A RECREATE: reset then present, so the cover comes down and the frame puts it back up. */
  reset();
  g_frames_presented = 3;
  ruu_gfx_set_surface((void*)0, (void*)0x2000);
  ruu_gfx_sync();
  report("recreate-samples");
  printf("recreated presented:%lld blits:%d swaps:%d after:%d\\n", (long long)g_frames_presented, blit_calls, swap_calls, (int)ruu_gfx_surface_ack());
  /* 4. a recreate whose frame will not present keeps the cover up */
  reset();
  blit_ok = 0;
  g_frames_presented = 2;
  ruu_gfx_set_surface((void*)0, (void*)0x3000);
  ruu_gfx_sync();
  report("failed-samples");
  printf("failed presented:%lld logs:%d after:%d\\n", (long long)g_frames_presented, log_lines, (int)ruu_gfx_surface_ack());
  /* 5. A NOTIFICATION DURING A HANDOVER IS DEFERRED, NOT CONSUMED: the blit that presents injects a
        second surface, so the nested sync sees it. The outer handover must finish into its own
        window, the ack must not answer 1 until both are done, and the second handover must happen
        on the next sync - with the count reset and the frame presented again. */
  reset();
  inject_next_surface = 1;
  printf("deferred-before gen:%lld\\n", (long long)g_gfx_gen);
  ruu_gfx_set_surface((void*)0, (void*)0x6000);
  ruu_gfx_sync();
  report("deferred-samples");
  printf("deferred presented:%lld blits:%d swaps:%d after:%d gen:%lld\\n", (long long)g_frames_presented, blit_calls, swap_calls, (int)ruu_gfx_surface_ack(), (long long)g_gfx_gen);
  ruu_gfx_sync();
  printf("second presented:%lld blits:%d swaps:%d after:%d gen:%lld\\n", (long long)g_frames_presented, blit_calls, swap_calls, (int)ruu_gfx_surface_ack(), (long long)g_gfx_gen);

  /* 6. a hand-off with no frame owed answers at once, and nothing is presented */
  reset();
  g_blit_last_ok = 0;
  ruu_gfx_set_surface((void*)0, (void*)0x4000);
  printf("before-sync ack:%d\\n", (int)ruu_gfx_surface_ack());
  ruu_gfx_sync();
  printf("idle after:%d swaps:%d\\n", (int)ruu_gfx_surface_ack(), swap_calls);
  return 0;
}
`;

test('the handover holds the frame, resets the count, and never acknowledges a window it is still using', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-handover-'));
  const c = join(dir, 'handover.c');
  writeFileSync(c, PREAMBLE + '\n' + handoverBlock() + '\n' + STUBS + '\n' + MAIN);
  const out = join(dir, 'handover');
  execFileSync('cc', ['-O1', '-o', out, c], { encoding: 'utf8' });
  const text = execFileSync(out, { encoding: 'utf8' });
  const line = (k) => {
    const m = text.split('\n').find((l) => l.startsWith(k + ' '));
    assert.ok(m, `no line "${k}" in:\n${text}`);
    return Object.fromEntries(m.split(' ').slice(1).map((kv) => kv.split(':')));
  };
  const held = line('held'), arrived = line('arrived'), again = line('again');
  const handover = line('handover-samples'), recreate = line('recreate-samples');
  const failedSamples = line('failed-samples'), failed = line('failed');
  const deferred = line('deferred'), deferredSamples = line('deferred-samples'), second = line('second'), before = line('before-sync'), idle = line('idle');

  // a draw with no window: recorded, nothing presented
  assert.equal(held.presented, '0');
  assert.equal(held.swaps, '0');

  // the surface arrives: the held frame is presented once, and the acknowledgement is 0 at every
  // point inside the handover - after the pending flag clears, during the install, at the
  // presentation's entry, at the blit and at the swap - and 1 only once it is over.
  assert.equal(handover.samples, '4');
  assert.equal(handover.ones, '0', 'the wrapper could free the window mid-handover');
  assert.equal(arrived.presented, '1');
  assert.equal(arrived.after, '1');
  assert.equal(arrived.swaps, '1');
  assert.equal(again.presented, '1');
  assert.equal(again.swaps, '1');

  // a recreate: same guarantee on the second handover, and the count is 1 after it - which is only
  // possible if the reset ran before the presentation
  assert.equal(recreate.ones, '0');
  assert.equal(recreated_value(text), '1');
  assert.equal(line('recreated').after, '1');

  // a recreate whose frame will not present: nothing acknowledged as shown, the cover stays up,
  // and the handover still ends (the window is released, so the ack goes back to 1)
  assert.equal(failedSamples.ones, '0');
  assert.equal(failed.presented, '0');
  assert.equal(failed.after, '1');

  // a notification during a handover: the ack is 0 at every point inside it, the second event is
  // still pending when the first handover ends, and it is installed by the next sync
  assert.equal(deferredSamples.ones, '0', 'the wrapper could free a window mid-handover');
  assert.equal(deferred.presented, '1', 'the second notification was consumed inside the first handover');
  assert.equal(deferred.swaps, '1', 'a frame was presented twice inside one handover');
  assert.equal(deferred.after, '0', 'the deferred notification was not left pending');
  assert.equal(Number(deferred.gen), Number(line('deferred-before').gen) + 2, 'the second notification was not recorded');
  assert.equal(second.presented, '1', 'the second handover did not reset then present');
  assert.equal(second.swaps, '2');
  assert.equal(second.after, '1');

  // a hand-off with no frame owed: pending before, acknowledged after, nothing presented
  assert.equal(before.ack, '0');
  assert.equal(idle.after, '1');
  assert.equal(idle.swaps, '0');
});

function recreated_value(text) {
  const m = text.split('\n').find((l) => l.startsWith('recreated '));
  const kv = Object.fromEntries(m.split(' ').slice(1).map((x) => x.split(':')));
  return kv.presented;
}

// The behaviour above is sampled where the code calls out, and a stub harness cannot stand in the
// few instructions between a pending flag clearing and a second flag being set - no call happens
// there, which is exactly why that gap was invisible. So the critical section itself is asserted:
// the handover's busy mark is set inside the same locked region that clears the pending flag, and
// the acknowledgement reads both flags inside one locked region. That is what makes the gap
// impossible rather than unlikely, and it is the only deterministic statement about it a stub build
// can make.
test('the handover marks itself busy inside the section that clears pending, and the ack reads one snapshot', () => {
  const src = readFileSync(llvmPath, 'utf8');
  const ackStart = src.indexOf('int64_t ruu_gfx_surface_ack(void) {');
  assert.ok(ackStart > 0, 'llvm.js no longer defines ruu_gfx_surface_ack');
  const ackBody = src.slice(ackStart, src.indexOf('\n}\n', ackStart) + 3);
  assert.match(ackBody, /ruu_gfx_lock\(\)/, 'the ack no longer takes the surface lock');
  assert.match(ackBody, /ruu_gfx_unlock\(\)/, 'the ack no longer releases the surface lock');
  assert.match(ackBody, /g_gfx_pend/, 'the ack no longer reads the pending flag');
  assert.match(ackBody, /g_gfx_busy/, 'the ack no longer reads the busy flag');

  const syncStart = src.indexOf('static void ruu_gfx_sync(void) {');
  const syncBody = src.slice(syncStart, src.indexOf('\n}\n', syncStart) + 3);
  const lockAt = syncBody.indexOf('ruu_gfx_lock();');
  const unlockAt = syncBody.indexOf('ruu_gfx_unlock();', lockAt);
  assert.ok(lockAt > 0 && unlockAt > lockAt, 'sync no longer has a critical section');
  const section = syncBody.slice(lockAt, unlockAt);
  assert.match(section, /g_gfx_pend = 0;/, 'the pending flag is no longer cleared in the section');
  assert.match(section, /g_gfx_busy = nw \? 1 : 0;/, 'the busy mark is not set in the same section that clears pending - a reader can see pending clear before busy is visible');
  assert.ok(syncBody.indexOf('g_gfx_busy = 0;') > syncBody.indexOf('ruu_gfx_present_pending();'),
    'busy is cleared before the frame is presented');
});
