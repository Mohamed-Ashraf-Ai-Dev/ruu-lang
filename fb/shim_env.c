// Host shim with env-configurable surface size (SHIM_W/SHIM_H, default 512x512).
// Dumps the framebuffer as PPM on every blit (test builds only draw on change).
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <math.h>
#include <string.h>
static unsigned char* fb = 0;
static int64_t fw = 0, fh = 0;
static unsigned char* s_surf = 0;
static int64_t s_sw = 0, s_sh = 0;
// GPU draw clip (mirrors gfx::set_clip on the CPU canvas): only GPU draw ops
// (tris/fringe/img/blur writes) are cut to it. Reads and the blit/present
// path are not. s_blend_px is the single rasterization seam.
static int64_t s_cx0 = 0, s_cy0 = 0, s_cx1 = 1 << 30, s_cy1 = 1 << 30;
void ruu_gfx_set_clip(int64_t x, int64_t y, int64_t w, int64_t h) {
  s_cx0 = x < 0 ? 0 : x; s_cy0 = y < 0 ? 0 : y;
  s_cx1 = x + w > fw ? fw : x + w; s_cy1 = y + h > fh ? fh : y + h;
}
void ruu_gfx_clear_clip(void) { s_cx0 = 0; s_cy0 = 0; s_cx1 = 1 << 30; s_cy1 = 1 << 30; }
static int64_t env_dim(const char* n, int64_t d) { const char* v = getenv(n); if (!v || !*v) return d; long long x = atoll(v); return x > 0 ? (int64_t)x : d; }
// SHIM_LATE_SURFACE=1 models the device contract: the surface has no size until it is brought
// up (ruu_gfx_ready, or the lazy bring-up inside blit/swap), so a program that reads the size
// before bringing the surface up sees 0 here exactly as it does on a phone. Off by default so
// existing host programs keep their behaviour.
static int s_up = 0;
// ruu_gfx_surface_gen(): how many times the surface has changed, so an app can tell a re-created
// window from a live one. ruu_gfx_ready() must not count: ready() brings the surface up itself,
// so a poll of it always answers 1 and the "it was down" edge never happens - that is why the GPU
// demo's repaint branch never ran and a recreated window came back showing the previous frame.
// A present does not count either: counting every swap would make a repainting app repaint
// forever, and the demo's loop expects one repaint per surface change.
static int64_t s_gen = 0;
int64_t ruu_gfx_surface_gen(void) { return s_gen; }
// Bench flags for the scripted wrapper below: whether the handover has happened, and whether the next
// ruu_gfx_ready() should add the bump the runtime's own EGL bring-up used to make - the defect, replayed
// so a test can watch the assertion refuse it. Both inert unless the harness sets the env.
static int s_surf_done = 0;
static int s_bad_pending = 0;
// The wrapper hands a new Surface in from the UI thread and the render thread adopts it later; on
// the host there is no window to adopt, so the shim records the one thing an app can observe.
// The same wrapper-side counters the device runtime keeps: every surface handed in, and the ones that
// carried a window. A program can only regenerate for a window, so these are what a regeneration count
// is asserted against rather than a number of events somebody believed the test caused. The generation
// moves only for a window, exactly as on the device: the generation a program polls equals the number
// of windows it could have repainted for, and a null handover is not one of them (counting it made one
// pause and resume into two regenerations, run 48647457192). The one other write to s_gen is
// SHIM_SURF_BAD below, which exists to be a generation change with no window behind it so a test can
// watch the assertion refuse it; no product run sets that variable.
static long long s_surf_sets = 0, s_surf_wins = 0;
int64_t ruu_gfx_surface_sets(void) { return s_surf_sets; }
int64_t ruu_gfx_surface_wins(void) { return s_surf_wins; }
// The size that came with the window. The device runtime keeps this pair in g_gfx_win_w/h and the app
// prints it on the frame line; the host has no window, so the surface it models is the size the shim was
// told to render, and a handover with no surface carries no size - the same two rules the device side
// follows. These two symbols were missing here entirely, so a host build of main.ruu could not link and
// every test in tests/masrofy_host_surface.test.js failed to BUILD rather than failing a check.
static int64_t s_win_w = 0, s_win_h = 0;
int64_t ruu_gfx_surface_win_w(void) { return s_win_w; }
int64_t ruu_gfx_surface_win_h(void) { return s_win_h; }
void ruu_gfx_set_surface(void* env, void* surf) {
  (void)env; s_surf_sets++;
  if (surf) { s_surf_wins++; s_gen++; s_win_w = env_dim("SHIM_W", 512); s_win_h = env_dim("SHIM_H", 512); }
}
int64_t ruu_gfx_ready(void) {
  // The defect, replayed where it happened: the app polls the generation, then calls ready(), and ready()
  // used to bump the same counter. SHIM_SURF_BAD makes that bump once, after the scripted handover, so
  // the app answers one window twice and a test can watch the surface counters catch it.
  if (s_bad_pending) { s_bad_pending = 0; s_gen++; }
  s_up = 1; return 1;
}
int64_t ruu_gfx_width(void) { if (!s_up && getenv("SHIM_LATE_SURFACE")) return 0; return env_dim("SHIM_W", 512); }
int64_t ruu_gfx_height(void) { if (!s_up && getenv("SHIM_LATE_SURFACE")) return 0; return env_dim("SHIM_H", 512); }
void ruu_gfx_clear(int64_t r, int64_t g, int64_t b) {
  // The shim's framebuffer IS the canvas. For the scaled path (ruu_gfx_blit_rect) a clear paints
  // the surface around the canvas, exactly as the device's GL clear does, so a host run at
  // SHIM_W/SHIM_H shows the picture a phone shows. Without a scaled surface the fb is the picture
  // the device's glClear would produce, so fill it: returning early here left every frame drawn
  // over the last one, which on a HUD made live numbers pile up into solid blocks.
  if (!s_surf) {
    if (!fb) return;
    for (int64_t i = 0; i < fw * fh; i++) { fb[i * 4] = (unsigned char)r; fb[i * 4 + 1] = (unsigned char)g; fb[i * 4 + 2] = (unsigned char)b; fb[i * 4 + 3] = 255; }
    return;
  }
  for (int64_t i = 0; i < s_sw * s_sh; i++) { s_surf[i * 4] = (unsigned char)r; s_surf[i * 4 + 1] = (unsigned char)g; s_surf[i * 4 + 2] = (unsigned char)b; s_surf[i * 4 + 3] = 255; }
}
void ruu_gfx_resolve_present(void); // defined in the appended Stage 4 part
int64_t ruu_gfx_swap(void) {
  // Resolve FBO (opt-in): present the offscreen frame before any dump.
  ruu_gfx_resolve_present();
  // FB_DUMP_SWAP=1 dumps the fb at every frame boundary (captures GPU-pass
  // scenes that never go through ruu_gfx_blit; blit's own FB_DUMP unchanged).
  if (fb && getenv("FB_DUMP_SWAP")) { FILE* f = fopen("/tmp/fb_dump.ppm", "wb"); fprintf(f, "P6\n%lld %lld\n255\n", (long long)fw, (long long)fh); for (int64_t i = 0; i < fw * fh; i++) fwrite(fb + i * 4, 1, 3, f); fclose(f); }
  return 1;
}
// The same size twice keeps the buffer it already has. A surface that comes back at the size it left
// at (a resume, an inset change) does not need ten megabytes freed and faulted in again; a new size
// still gets a new buffer. The buffer is NOT zeroed on reuse: new_canvas_scaled fills it immediately,
// which is the only contract callers have ever relied on.
int64_t ruu_gfx_fb_init(int64_t w, int64_t h) {
  if (fb && fw == w && fh == h) { s_cx0 = 0; s_cy0 = 0; s_cx1 = 1 << 30; s_cy1 = 1 << 30; return 1; }
  free(fb);
  fb = malloc(w * h * 4);
  if (!fb) return 0;
  fw = w; fh = h; s_cx0 = 0; s_cy0 = 0; s_cx1 = 1 << 30; s_cy1 = 1 << 30;
  return 1;
}
// Milliseconds from this process starting to now, from the kernel's own record rather than from
// anything the program did: field 22 of /proc/self/stat is the start time in CLOCK_BOOTTIME ticks,
// and CLOCK_BOOTTIME is the clock that keeps counting across a suspend. "Now" comes from the same
// clock the kernel counted with, and the tick rate from sysconf, never from an assumed 100.
// The four libc calls below are declared by hand because this is the host twin, same source as the phone.
#define RUU_O_RDONLY 0
#define RUU_CLOCK_BOOTTIME 7
#define RUU_SC_CLK_TCK 2
int open(const char*, int, ...);
long read(int, void*, unsigned long);
int close(int);
long sysconf(int);
int64_t ruu_gfx_proc_start_ms(void) {
  struct timespec ts;
  if (clock_gettime(RUU_CLOCK_BOOTTIME, &ts) != 0) return 0;
  int64_t now_ms = (int64_t)ts.tv_sec * 1000 + (int64_t)(ts.tv_nsec / 1000000);
  int fd = open("/proc/self/stat", RUU_O_RDONLY);
  if (fd < 0) return 0;
  char buf[1024];
  long n = read(fd, buf, sizeof(buf) - 1);
  close(fd);
  if (n <= 0) return 0;
  buf[n] = 0;
  long i = 0;
  while (i < n && buf[i] != '(') i++;      // the comm field can hold spaces and parentheses
  while (i < n && buf[i] != ')') i++;
  if (i >= n) return 0;
  i++;
  int field = 2;
  int64_t start_ticks = 0;
  while (i < n && field < 22) {
    while (i < n && buf[i] == ' ') i++;
    if (i >= n) break;
    field++;
    if (buf[i] >= '0' && buf[i] <= '9') {
      int64_t v = 0;
      while (i < n && buf[i] >= '0' && buf[i] <= '9') { v = v * 10 + (buf[i] - '0'); i++; }
      if (field == 22) { start_ticks = v; break; }
    } else {
      while (i < n && buf[i] != ' ') i++;
    }
  }
  if (start_ticks <= 0) return 0;
  long ticks = sysconf(RUU_SC_CLK_TCK);
  if (ticks <= 0) ticks = 100;
  return now_ms - start_ticks * 1000 / (int64_t)ticks;
}

// Milliseconds on CLOCK_BOOTTIME, the clock that keeps counting across a suspend. It is the same
// clock the Android wrapper stamps a launch with (SystemClock.elapsedRealtime), so a timestamp
// taken in Java can be subtracted from this with no unit and no epoch in between.
int64_t ruu_gfx_boottime_ms(void) {
  struct timespec ts;
  if (clock_gettime(RUU_CLOCK_BOOTTIME, &ts) != 0) return 0;
  return (int64_t)ts.tv_sec * 1000 + (int64_t)(ts.tv_nsec / 1000000);
}
void ruu_gfx_fb_fill(int64_t v) { unsigned char* p = fb; for (int64_t i = 0; i < fw * fh; i++) { *p++ = (v >> 24) & 255; *p++ = (v >> 16) & 255; *p++ = (v >> 8) & 255; *p++ = v & 255; } }
// Seam crossings. The drawing code reaches the framebuffer through these four functions and nothing
// else, on the host and on the device alike, so counting calls here counts exactly what the device pays
// per frame: one crossing per call, whatever the call does on the other side. A probe resets the
// counters around one shape and reads them back, which is how a fill can be reported in crossings and
// not only in milliseconds - a count does not depend on the machine being quiet.
static long long cx_get = 0, cx_set = 0, cx_rect = 0, cx_span = 0, cx_brect = 0;
// Counting is on unless a program turns it off, which is the opposite of the device default: the device
// pays an increment on every seam call in the app's own frames and the host does not, so the host keeps
// counting by default and ruu_gfx_fb_cx_enable(0) is what turns it off.
static int cx_on = 1;
void ruu_gfx_fb_cx_enable(int64_t on) { cx_on = on ? 1 : 0; cx_brect = 0; cx_span = 0; }
void ruu_gfx_fb_cx_reset(void) { cx_get = 0; cx_set = 0; cx_rect = 0; cx_span = 0; cx_brect = 0; }
int64_t ruu_gfx_fb_cx(int64_t which) {
  if (which == 0) return cx_get;
  if (which == 1) return cx_set;
  if (which == 2) return cx_rect;
  if (which == 3) return cx_span;
  // 4 is the row composite's call, the same number the device env answers, so a probe's counts read the
  // same on both.
  if (which == 4) return cx_brect;
  return 0;
}

void ruu_gfx_fb_set(int64_t x, int64_t y, int64_t v) { cx_set++; if (!fb || x < 0 || y < 0 || x >= fw || y >= fh) return; unsigned char* p = fb + (y * fw + x) * 4; p[0] = (v >> 24) & 255; p[1] = (v >> 16) & 255; p[2] = (v >> 8) & 255; p[3] = v & 255; }
// A native pixel buffer the Ruu side addresses by an opaque integer handle.
//
// THE GAP THIS FILLS, AND WHY IT IS NOT THE DESIGN. Ruu can hand native code coordinates and integers but
// not memory it owns: `extern "C"` cannot take a buffer, so anything native must touch - the framebuffer,
// a coverage mask, a blurred silhouette - has to live in native memory and be addressed by index. That is
// a hole in the seam, not a property of drawing. The shape that closes it is a scoped borrow,
// `with_buffer(v, |ptr| ...)`, where the Vec cannot be reallocated or freed for the duration of the call,
// so the ownership model can see the borrow and still prove what it proves today. A raw pointer handed
// over without that is the LTM memo problem again: native holds an address, the Vec reallocates, and the
// proof cannot see it. Until the language has the borrow, this handle is the honest workaround, and it is
// built as one general buffer rather than one per caller so there is a single mechanism to keep equal
// instead of a shadow one and a glyph one that drift apart.
//
// Cells are `cell` bytes wide (1 for a coverage mask, 4 for premultiplied RGBA). The blur below works on
// the low byte of each cell, which is the coverage, because a blurred silhouette is one colour times a
// coverage and storing the other three bytes would be three quarters of the buffer spent on a constant.
// The arithmetic is the Ruu blur's tap for tap - same nine weights, same fixed-point spacing, same
// rounding - because the alpha channel's result does not depend on the other three. A probe compares the
// two cell for cell on a composited canvas rather than trusting that sentence.
#define RUU_BUF_MAX 8
static unsigned char* g_buf[RUU_BUF_MAX];
static int64_t g_buf_w[RUU_BUF_MAX];
static int64_t g_buf_h[RUU_BUF_MAX];
static int64_t g_buf_cell[RUU_BUF_MAX];

int64_t ruu_gfx_buf_new(int64_t w, int64_t h, int64_t cell) {
  if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return -1;
  if (cell != 1 && cell != 4) return -1;
  for (int64_t i = 0; i < RUU_BUF_MAX; i++) {
    if (!g_buf[i]) {
      g_buf[i] = (unsigned char*)calloc((size_t)(w * h * cell), 1);
      if (!g_buf[i]) return -1;
      g_buf_w[i] = w; g_buf_h[i] = h; g_buf_cell[i] = cell;
      return i;
    }
  }
  return -1;
}

void ruu_gfx_buf_free(int64_t handle) {
  if (handle < 0 || handle >= RUU_BUF_MAX) return;
  free(g_buf[handle]); g_buf[handle] = 0; g_buf_w[handle] = 0; g_buf_h[handle] = 0; g_buf_cell[handle] = 0;
}

int64_t ruu_gfx_buf_len(int64_t handle) {
  if (handle < 0 || handle >= RUU_BUF_MAX || !g_buf[handle]) return 0;
  return g_buf_w[handle] * g_buf_h[handle];
}

void ruu_gfx_buf_set(int64_t handle, int64_t x, int64_t y, int64_t v) {
  if (handle < 0 || handle >= RUU_BUF_MAX || !g_buf[handle]) return;
  if (x < 0 || y < 0 || x >= g_buf_w[handle] || y >= g_buf_h[handle]) return;
  unsigned char* p = g_buf[handle] + (y * g_buf_w[handle] + x) * g_buf_cell[handle];
  int64_t c = g_buf_cell[handle];
  for (int64_t b = 0; b < c; b++) p[b] = (unsigned char)((v >> (8 * b)) & 255);
}

int64_t ruu_gfx_buf_get(int64_t handle, int64_t x, int64_t y) {
  if (handle < 0 || handle >= RUU_BUF_MAX || !g_buf[handle]) return 0;
  if (x < 0 || y < 0 || x >= g_buf_w[handle] || y >= g_buf_h[handle]) return 0;
  unsigned char* p = g_buf[handle] + (y * g_buf_w[handle] + x) * g_buf_cell[handle];
  int64_t v = 0;
  for (int64_t b = g_buf_cell[handle] - 1; b >= 0; b--) v = (v << 8) | p[b];
  return v;
}

static int64_t ruu_buf_wt(int64_t k) {
  int64_t a = k < 0 ? -k : k;
  if (a == 0) return 2993720;
  if (a == 1) return 2259780;
  if (a == 2) return 971920;
  if (a == 3) return 238180;
  return 33260;
}

static int ruu_buf_clamp(int64_t v) {
  int64_t q = (v + 327680000000LL) / 655360000000LL;
  if (q > 255) q = 255;
  if (q < 0) q = 0;
  return (int)q;
}

// The nine-tap separable blur over the coverage byte of every cell, in place.
void ruu_gfx_buf_blur_alpha(int64_t handle, int64_t radius) {
  if (handle < 0 || handle >= RUU_BUF_MAX || !g_buf[handle] || radius <= 0) return;
  int64_t w = g_buf_w[handle], ht = g_buf_h[handle], cell = g_buf_cell[handle];
  unsigned char* src = g_buf[handle];
  unsigned char* tmp = (unsigned char*)malloc((size_t)(w * ht));
  if (!tmp) return;
  int64_t sp = (radius * 65536) / 4;
  int64_t koff[9], kfr[9], kwt[9], kinv[9];
  for (int64_t k = -4; k <= 4; k++) {
    int64_t off0 = k * sp;
    int64_t i0 = off0 / 65536;
    if (off0 < 0 && off0 % 65536 != 0) i0 -= 1;
    int64_t fr0 = off0 - i0 * 65536;
    koff[k + 4] = i0; kfr[k + 4] = fr0; kwt[k + 4] = ruu_buf_wt(k); kinv[k + 4] = 65536 - fr0;
  }
  for (int64_t y = 0; y < ht; y++) {
    for (int64_t x = 0; x < w; x++) {
      int64_t acc = 0;
      for (int64_t k = -4; k <= 4; k++) {
        int64_t kk = k + 4;
        int64_t sx0 = x + koff[kk]; if (sx0 < 0) sx0 = 0; if (sx0 > w - 1) sx0 = w - 1;
        int64_t sx1 = x + koff[kk] + 1; if (sx1 < 0) sx1 = 0; if (sx1 > w - 1) sx1 = w - 1;
        acc += kwt[kk] * ((int64_t)src[(y * w + sx0) * cell] * kinv[kk] + (int64_t)src[(y * w + sx1) * cell] * kfr[kk]);
      }
      tmp[y * w + x] = (unsigned char)ruu_buf_clamp(acc);
    }
  }
  for (int64_t y = 0; y < ht; y++) {
    for (int64_t x = 0; x < w; x++) {
      int64_t acc = 0;
      for (int64_t k = -4; k <= 4; k++) {
        int64_t kk = k + 4;
        int64_t sy0 = y + koff[kk]; if (sy0 < 0) sy0 = 0; if (sy0 > ht - 1) sy0 = ht - 1;
        int64_t sy1 = y + koff[kk] + 1; if (sy1 < 0) sy1 = 0; if (sy1 > ht - 1) sy1 = ht - 1;
        acc += kwt[kk] * ((int64_t)tmp[sy0 * w + x] * kinv[kk] + (int64_t)tmp[sy1 * w + x] * kfr[kk]);
      }
      src[(y * w + x) * cell] = (unsigned char)ruu_buf_clamp(acc);
    }
  }
  free(tmp);
}

int64_t ruu_gfx_fb_get(int64_t x, int64_t y) { cx_get++; if (!fb || x < 0 || y < 0 || x >= fw || y >= fh) return 0; unsigned char* p = fb + (y * fw + x) * 4; return ((int64_t)p[0] << 24) | ((int64_t)p[1] << 16) | ((int64_t)p[2] << 8) | p[3]; }
#include "../compiler/backend/fbrow/blend_row.h"
void ruu_gfx_fb_blend_row(int64_t x, int64_t y, int64_t len, const unsigned char* src) { ruu_fb_blend_row_impl(fb, fw, fh, x, y, len, src); }
// One pixel is four bytes and they are always stored in that order, whatever the host's endianness,
// so the fill builds the four bytes once and copies the word: four byte stores a pixel became one
// word store a pixel, and the bytes written are the same bytes in the same places. A union rather
// than a cast, so the byte order cannot depend on how a pointer cast would be read.
void ruu_gfx_fb_rect(int64_t x, int64_t y, int64_t w, int64_t h, int64_t v) {
  cx_rect++;
  if (!fb) return;
  if (x < 0) { w += x; x = 0; }
  if (y < 0) { h += y; y = 0; }
  if (x + w > fw) w = fw - x;
  if (y + h > fh) h = fh - y;
  if (w <= 0 || h <= 0) return;
  union { unsigned char b[4]; uint32_t w; } px;
  px.b[0] = (unsigned char)((v >> 24) & 255);
  px.b[1] = (unsigned char)((v >> 16) & 255);
  px.b[2] = (unsigned char)((v >> 8) & 255);
  px.b[3] = (unsigned char)(v & 255);
  for (int64_t r = y; r < y + h; r++) {
    unsigned char* p = fb + (r * fw + x) * 4;
    for (int64_t i = 0; i < w; i++) { ((uint32_t*)p)[0] = px.w; p += 4; }
  }
}
void ruu_gfx_fb_blend_span(int64_t x, int64_t y, int64_t len, int64_t v) { if (cx_on) cx_span++; if (!fb || len <= 0 || y < 0 || y >= fh) return; if (x < 0) { len += x; x = 0; } if (x + len > fw) len = fw - x; if (len <= 0) return; unsigned sa = (unsigned)(v & 255); if (sa == 0) return; unsigned sr = (unsigned)((v >> 24) & 255), sg = (unsigned)((v >> 16) & 255), sb = (unsigned)((v >> 8) & 255); unsigned char* p = fb + (y * fw + x) * 4; if (sa >= 255) { for (int64_t i = 0; i < len; i++) { p[0] = (unsigned char)sr; p[1] = (unsigned char)sg; p[2] = (unsigned char)sb; p[3] = 255; p += 4; } return; } for (int64_t i = 0; i < len; i++) { p[0] = (unsigned char)((sr * sa + p[0] * (255 - sa) + 127) / 255); p[1] = (unsigned char)((sg * sa + p[1] * (255 - sa) + 127) / 255); p[2] = (unsigned char)((sb * sa + p[2] * (255 - sa) + 127) / 255); p[3] = 255; p += 4; } }
// The row composite's seam call: one call lands k device rows of one value, which is the same blend
// blend_span does, in a loop, in C. It has to be defined here as well as in the device env
// (compiler/backend/llvm.js): a function only one of the two bodies defines is a link error on the other,
// which is how this one was found - the fill probe could not build on the host until it was added.
void ruu_gfx_fb_blend_rect(int64_t x, int64_t y, int64_t w, int64_t h, int64_t v) {
  if (cx_on) cx_brect++;
  if (!fb || w <= 0 || h <= 0) return;
  for (int64_t r = 0; r < h; r++) ruu_gfx_fb_blend_span(x, y + r, w, v);
}
// The same upload accounting the device runtime keeps, so a program that prints it builds and runs
// on the host too. The host blit is a copy into the dump surface; the counters mean what they mean on
// the device: how many times the canvas went out and how many bytes each time.
static long long g_blit_calls = 0, g_blit_bytes = 0;
int64_t ruu_gfx_blit_calls(void) { return g_blit_calls; }
int64_t ruu_gfx_blit_bytes(void) { return g_blit_bytes; }
// The device runtime's four-way split of a blit, kept here so a program that prints it builds on the
// host too. The host has no texture store and no swap, so the host's texspec and upload are the copy it
// actually does and the swap is zero: the numbers mean what they mean on the device, and this file only
// keeps the program compiling and the fields present.
// The device's count of how many times the blit program was built. The host has no GL program, so this
// stays zero: it keeps the field on the frame line, and a zero here on the host means nothing.
static long long g_blit_prog_builds = 0;
int64_t ruu_gfx_blit_prog_builds(void) { return 0; }
// The host has no EGL surface or context, so these read 0: the field is on the frame line so a reader
// can tell a host frame from a device frame, and a non-zero here would mean the field is fed from
// something other than the calls it names.
int64_t ruu_gfx_egl_surf_creates(void) { return 0; }
int64_t ruu_gfx_egl_surf_destroys(void) { return 0; }
int64_t ruu_gfx_egl_ctx_creates(void) { return 0; }
int64_t ruu_gfx_blit_prog_builds_total(void) { return g_blit_prog_builds; }
static long long g_blit_setup_us = 0, g_blit_texspec_us = 0, g_blit_upload_us = 0, g_blit_draw_us = 0, g_blit_swap_us = 0;
int64_t ruu_gfx_blit_setup_us(void) { return g_blit_setup_us; }
int64_t ruu_gfx_blit_texspec_us(void) { return g_blit_texspec_us; }
int64_t ruu_gfx_blit_upload_us(void) { return g_blit_upload_us; }
int64_t ruu_gfx_blit_draw_us(void) { return g_blit_draw_us; }
int64_t ruu_gfx_blit_swap_us(void) { return g_blit_swap_us; }
static int64_t shim_now_us(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (int64_t)ts.tv_sec * 1000000 + ts.tv_nsec / 1000;
}
int64_t ruu_gfx_blit(int64_t x, int64_t y) {
  (void)x; (void)y;
  if (fb && getenv("FB_DUMP")) { FILE* f = fopen("/tmp/fb_dump.ppm", "wb"); fprintf(f, "P6\n%lld %lld\n255\n", (long long)fw, (long long)fh); for (int64_t i = 0; i < fw * fh; i++) fwrite(fb + i * 4, 1, 3, f); fclose(f); }
  return 1;
}
// Scaled blit, mirroring the device path: the canvas (fw x fh) is nearest-neighbour scaled into
// a SHIM_W x SHIM_H surface at (x, y) with size (dw, dh), and the dump is that surface, so a
// host run at SHIM_W=1080 SHIM_H=2400 shows exactly the picture a phone of that size shows.
// A FAKE WRAPPER, so the surface bookkeeping can be exercised on the host and not only by a dispatch.
// On a phone the SurfaceHolder hands in a null surface when the window goes away and the window on the
// next change; the host has no such thing, so the harness scripts that pair by frame number:
//   SHIM_SURF_AT=N   before frame N's blit, hand in a null surface and then a window, as the wrapper does
//   SHIM_SURF_BAD=1  add a generation change with no window behind it - synthetic, not a reproduction of
//                    any past bug - so a test can watch the assertion refuse one
//   SHIM_FRAMES=N    exit after frame N is complete, so a looping app terminates and its log is whole
// The counters here mean what they mean on the device: how many surfaces were handed over and how many
// carried a window, which is what a regeneration count is asserted against.
static long long s_blit_n = 0;
static int s_bench_exit(void) { fflush(stdout); exit(0); return 0; }
int64_t ruu_gfx_blit_rect(int64_t x, int64_t y, int64_t dw, int64_t dh) {
  s_blit_n += 1;
  {
    const char* nf = getenv("SHIM_FRAMES");
    if (nf && nf[0] && s_blit_n > atoll(nf)) s_bench_exit();
  }
  s_up = 1;
  g_blit_calls += 1;
  g_blit_bytes += (long long)fw * (long long)fh * 4;
  g_blit_setup_us = 0;
  g_blit_texspec_us = 0;
  g_blit_draw_us = 0;
  g_blit_swap_us = 0;
  {
    int64_t t0 = shim_now_us();
    (void)t0;
    g_blit_upload_us = shim_now_us() - t0;
  }
  if (!fb || fw <= 0 || fh <= 0 || dw <= 0 || dh <= 0) return 0;
  if (!s_surf || s_sw != fw * 0 + env_dim("SHIM_W", 512) || s_sh != env_dim("SHIM_H", 512)) {
    free(s_surf); s_sw = env_dim("SHIM_W", 512); s_sh = env_dim("SHIM_H", 512);
    s_surf = (unsigned char*)malloc((size_t)(s_sw * s_sh * 4));
    if (!s_surf) { s_sw = 0; s_sh = 0; return 0; }
    // Only on allocation: from then on the surface keeps what the program painted (its clear,
    // then the scaled canvas), which is what a real surface does between frames.
    memset(s_surf, 0, (size_t)(s_sw * s_sh * 4));
  }
  for (int64_t r = 0; r < dh; r++) {
    int64_t dy = y + r;
    if (dy < 0 || dy >= s_sh) continue;
    int64_t sy = (r * fh) / dh;
    if (sy < 0 || sy >= fh) continue;
    for (int64_t c = 0; c < dw; c++) {
      int64_t dx = x + c;
      if (dx < 0 || dx >= s_sw) continue;
      int64_t sx = (c * fw) / dw;
      if (sx < 0 || sx >= fw) continue;
      unsigned char* src = fb + (sy * fw + sx) * 4;
      unsigned char* dst = s_surf + (dy * s_sw + dx) * 4;
      dst[0] = src[0]; dst[1] = src[1]; dst[2] = src[2]; dst[3] = 255;
    }
  }
  // Written to a temp file and renamed, so a dump is never half a file when the run is killed.
  if (getenv("FB_DUMP")) {
    // SHIM_FB_DUMP_PATH lets a test (or a parallel run) dump somewhere other than the shared
    // /tmp/fb_dump.ppm, so two runs never race for one file.
    const char* dp = getenv("SHIM_FB_DUMP_PATH");
    const char* path = dp && *dp ? dp : "/tmp/fb_dump.ppm";
    char tmp[512];
    snprintf(tmp, sizeof tmp, "%s.tmp", path);
    FILE* f = fopen(tmp, "wb");
    if (f) {
      fprintf(f, "P6\n%lld %lld\n255\n", (long long)s_sw, (long long)s_sh);
      for (int64_t i = 0; i < s_sw * s_sh; i++) fwrite(s_surf + i * 4, 1, 3, f);
      fclose(f);
      rename(tmp, path);
    }
  }
  return 1;
}
char* ruu_gfx_hash_rgb(int64_t x, int64_t y, int64_t w, int64_t h) {
  // Ruu adopts the returned pointer as the string and frees it at scope end,
  // so this MUST be a fresh allocation, never a static buffer.
  char* out = (char*)malloc(24); if (!out) return 0;
  out[0] = '0'; out[1] = 0;
  if (!fb) return out;
  if (x < 0 || y < 0 || x + w > fw || y + h > fh) return out;
  long long hh = 0; const long long M = 140737488355328LL;
  for (int64_t r = y; r < y + h; r++) for (int64_t c = x; c < x + w; c++) { unsigned char* p = fb + (r * fw + c) * 4; hh = (hh * 131 + p[0]) % M; hh = (hh * 131 + p[1]) % M; hh = (hh * 131 + p[2]) % M; }
  snprintf(out, 24, "%lld", hh); return out;
}
int64_t ruu_gfx_gl_error(void) { return 0; }
void ruu_gfx_sleep(int64_t ms) {
  // The handover is scripted here rather than at a blit, because an idle app sleeps: a real wrapper
  // hands in the null surface when the window goes away and the window on the next change, and this is
  // the moment the app is between frames, which is where a phone's surfaceDestroyed lands too.
  const char* at = getenv("SHIM_SURF_AT");
  if (!s_surf_done && at && at[0] && s_blit_n >= atoll(at)) {
    s_surf_done = 1;
    ruu_gfx_set_surface(0, 0);
    ruu_gfx_set_surface(0, (void*)1);
    // A SYNTHETIC generation change with no window behind it, so a test can watch the assertion refuse
    // one. It is NOT a reproduction of any historical bug: the egl_up bump is gone (fa0b12d) and the
    // real null handover no longer moves the generation either (50be932), so what the real paths do now
    // is held by the `if (surf)` guard on both writes, not by this. Do not read this line as precedent -
    // "the shim bumps without a window, so the runtime may too" is exactly the change it must prevent.
    // No product run sets SHIM_SURF_BAD.
    if (getenv("SHIM_SURF_BAD")) s_bad_pending = 1;
  }
  const char* nf = getenv("SHIM_FRAMES");
  if (nf && nf[0] && s_blit_n >= atoll(nf)) s_bench_exit();
  struct timespec ts; ts.tv_sec = ms / 1000; ts.tv_nsec = (ms % 1000) * 1000000L; nanosleep(&ts, 0);
}

// Host implementations of the Stage 4 GPU seam, against the shim framebuffer.
// Mirrors the GLES glue: 4 floats per vertex (x, y, u, v), fixed-point 1/256 px
// coordinates and UVs, solid/linear/radial/texture fills computed in normalized
// [0,1] space (same as the device shader), region blur, single-pixel readback.
// Differences vs device GLES: triangle edges are point-sampled at pixel centers
// (GLES rasterization rules differ at exact edges), and blending rounds like
// the CPU blend ((x+127)/255) instead of the GL's fixed-point rounding.

static float* s_bt = 0;
static int64_t s_bt_n = 0, s_bt_cap = 0; // floats

void ruu_gfx_tris_clear(void) { s_bt_n = 0; }
int64_t ruu_gfx_tris_count(void) { return s_bt_n / 12; }
static void s_tris_grow(int64_t need) {
  if (s_bt_n + need > s_bt_cap) {
    int64_t nc = s_bt_cap ? s_bt_cap * 2 : 8192;
    while (nc < s_bt_n + need) nc *= 2;
    float* nb = (float*)realloc(s_bt, (size_t)nc * sizeof(float));
    if (!nb) return;
    s_bt = nb; s_bt_cap = nc;
  }
}
void ruu_gfx_tris_add(int64_t x1, int64_t y1, int64_t x2, int64_t y2, int64_t x3, int64_t y3) {
  s_tris_grow(12);
  if (!s_bt) return;
  float* p = s_bt + s_bt_n;
  p[0] = (float)x1 / 256.0f; p[1] = (float)y1 / 256.0f; p[2] = 0.0f; p[3] = 0.0f;
  p[4] = (float)x2 / 256.0f; p[5] = (float)y2 / 256.0f; p[6] = 0.0f; p[7] = 0.0f;
  p[8] = (float)x3 / 256.0f; p[9] = (float)y3 / 256.0f; p[10] = 0.0f; p[11] = 0.0f;
  s_bt_n += 12;
}
void ruu_gfx_tris_add_uv(int64_t x1, int64_t y1, int64_t u1, int64_t v1, int64_t x2, int64_t y2, int64_t u2, int64_t v2, int64_t x3, int64_t y3, int64_t u3, int64_t v3) {
  s_tris_grow(12);
  if (!s_bt) return;
  float* p = s_bt + s_bt_n;
  p[0] = (float)x1 / 256.0f; p[1] = (float)y1 / 256.0f; p[2] = (float)u1 / 256.0f; p[3] = (float)v1 / 256.0f;
  p[4] = (float)x2 / 256.0f; p[5] = (float)y2 / 256.0f; p[6] = (float)u2 / 256.0f; p[7] = (float)v2 / 256.0f;
  p[8] = (float)x3 / 256.0f; p[9] = (float)y3 / 256.0f; p[10] = (float)u3 / 256.0f; p[11] = (float)v3 / 256.0f;
  s_bt_n += 12;
}

static int s_style = 0;
static float s_gp[4];
static float s_gc0[4], s_gc1[4];
static void s_unpack(int64_t v, float* out) {
  out[0] = (float)((v >> 24) & 255) / 255.0f;
  out[1] = (float)((v >> 16) & 255) / 255.0f;
  out[2] = (float)((v >> 8) & 255) / 255.0f;
  out[3] = (float)(v & 255) / 255.0f;
}
void ruu_gfx_fill_solid(void) { s_style = 0; }
void ruu_gfx_grad_linear(int64_t x0, int64_t y0, int64_t x1, int64_t y1, int64_t c0, int64_t c1) {
  s_style = 1;
  s_gp[0] = (float)x0 / 256.0f; s_gp[1] = (float)y0 / 256.0f;
  s_gp[2] = (float)x1 / 256.0f; s_gp[3] = (float)y1 / 256.0f;
  s_unpack(c0, s_gc0); s_unpack(c1, s_gc1);
}
void ruu_gfx_grad_radial(int64_t cx, int64_t cy, int64_t r, int64_t c0, int64_t c1) {
  s_style = 2;
  s_gp[0] = (float)cx / 256.0f; s_gp[1] = (float)cy / 256.0f;
  s_gp[2] = (float)r / 256.0f; s_gp[3] = 0.0f;
  s_unpack(c0, s_gc0); s_unpack(c1, s_gc1);
}

static unsigned char* s_tx = 0;
static int64_t s_tx_w = 0, s_tx_h = 0;
int64_t ruu_gfx_tex_init(int64_t w, int64_t h) {
  if (w <= 0 || h <= 0 || w > 4096 || h > 4096) return 0;
  free(s_tx);
  s_tx = (unsigned char*)malloc((size_t)w * (size_t)h * 4);
  if (!s_tx) { s_tx_w = 0; s_tx_h = 0; return 0; }
  memset(s_tx, 0, (size_t)w * (size_t)h * 4);
  s_tx_w = w; s_tx_h = h;
  return 1;
}
void ruu_gfx_tex_set(int64_t x, int64_t y, int64_t v) {
  if (!s_tx || x < 0 || y < 0 || x >= s_tx_w || y >= s_tx_h) return;
  unsigned char* p = s_tx + ((size_t)y * (size_t)s_tx_w + (size_t)x) * 4;
  p[0] = (unsigned char)((v >> 24) & 255); p[1] = (unsigned char)((v >> 16) & 255);
  p[2] = (unsigned char)((v >> 8) & 255); p[3] = (unsigned char)(v & 255);
}
static int64_t s_bind = 0;
void ruu_gfx_tex_bind(int64_t id) { s_bind = id; s_style = id > 0 ? 3 : 0; }
// tex_upload snapshots the staging buffer: on the device the atlas is its own GL
// texture (g_style_tex) and later img staging cannot clobber it. Mirror that here.
static unsigned char* s_atlas = 0; static int64_t s_atlas_w = 0, s_atlas_h = 0;
int64_t ruu_gfx_tex_upload(void) {
  s_bind = 0;
  if (!s_tx || s_tx_w <= 0) return 0;
  free(s_atlas);
  s_atlas = (unsigned char*)malloc((size_t)s_tx_w * (size_t)s_tx_h * 4);
  if (!s_atlas) { s_atlas_w = 0; s_atlas_h = 0; return 0; }
  memcpy(s_atlas, s_tx, (size_t)s_tx_w * (size_t)s_tx_h * 4);
  s_atlas_w = s_tx_w; s_atlas_h = s_tx_h;
  s_style = 3;
  return 1;
}
void ruu_gfx_style_tint(void) { s_style = 4; }

typedef struct { unsigned char* px; int64_t w, h; } SImg;
static SImg s_imgs[64];
static int s_imgs_n = 0;
static void s_blend_px(int64_t x, int64_t y, float r, float g, float b, float a) {
  if (!fb || x < 0 || y < 0 || x >= fw || y >= fh) return;
  if (x < s_cx0 || y < s_cy0 || x >= s_cx1 || y >= s_cy1) return;
  unsigned sa = (unsigned)(a * 255.0f + 0.5f);
  if (sa == 0) return;
  unsigned sr = (unsigned)(r * 255.0f + 0.5f), sg = (unsigned)(g * 255.0f + 0.5f), sb = (unsigned)(b * 255.0f + 0.5f);
  unsigned char* p = fb + (y * fw + x) * 4;
  p[0] = (unsigned char)((sr * sa + p[0] * (255 - sa) + 127) / 255);
  p[1] = (unsigned char)((sg * sa + p[1] * (255 - sa) + 127) / 255);
  p[2] = (unsigned char)((sb * sa + p[2] * (255 - sa) + 127) / 255);
  p[3] = 255;
}

// Shade one pixel center in normalized space, mirroring the device shader.
static void s_shade(float px, float py, float u, float v, const float col[4], float out[4]) {
  if (s_style == 0) { out[0] = col[0]; out[1] = col[1]; out[2] = col[2]; out[3] = col[3]; return; }
  if (s_style == 3 || s_style == 4) {
    unsigned char* tpx = s_atlas; int64_t tw = s_atlas_w, th = s_atlas_h;
    if (s_bind > 0 && s_bind <= s_imgs_n && s_imgs[s_bind - 1].px) { tpx = s_imgs[s_bind - 1].px; tw = s_imgs[s_bind - 1].w; th = s_imgs[s_bind - 1].h; }
    if (!tpx) { out[0] = col[0]; out[1] = col[1]; out[2] = col[2]; out[3] = col[3]; return; }
    int64_t iu = (int64_t)(u * (float)tw);
    int64_t iv = (int64_t)(v * (float)th);
    if (iu < 0) iu = 0; if (iu >= tw) iu = tw - 1;
    if (iv < 0) iv = 0; if (iv >= th) iv = th - 1;
    unsigned char* q = tpx + (iv * tw + iu) * 4;
    if (s_style == 4) { // glyph tint: rgb from the draw color, a = col.a * coverage
      out[0] = col[0]; out[1] = col[1]; out[2] = col[2];
      out[3] = (float)q[3] / 255.0f * col[3];
    } else {
      // texel * draw colour: white leaves the texel unchanged, anything else tints it
      out[0] = (float)q[0] / 255.0f * col[0]; out[1] = (float)q[1] / 255.0f * col[1]; out[2] = (float)q[2] / 255.0f * col[2];
      out[3] = (float)q[3] / 255.0f * col[3];
    }
    return;
  }
  float aw = fw > 0 ? (float)fw : 1.0f, ah = fh > 0 ? (float)fh : 1.0f;
  float nx = px / aw, ny = py / ah;
  float gx0 = s_gp[0] / aw, gy0 = s_gp[1] / ah, gx1 = s_gp[2] / aw, gy1 = s_gp[3] / ah;
  float t;
  if (s_style == 1) {
    float dx = gx1 - gx0, dy = gy1 - gy0;
    float l2 = dx * dx + dy * dy;
    t = l2 > 0.0f ? ((nx - gx0) * dx + (ny - gy0) * dy) / l2 : 0.0f;
  } else {
    float aspect = aw / ah;
    float dx = (nx - gx0) * aspect, dy = ny - gy0;
    t = s_gp[2] > 0.0f ? sqrtf(dx * dx + dy * dy) / (s_gp[2] / aw) : 0.0f;
  }
  if (t < 0.0f) t = 0.0f; if (t > 1.0f) t = 1.0f;
  out[0] = s_gc0[0] + (s_gc1[0] - s_gc0[0]) * t;
  out[1] = s_gc0[1] + (s_gc1[1] - s_gc0[1]) * t;
  out[2] = s_gc0[2] + (s_gc1[2] - s_gc0[2]) * t;
  out[3] = s_gc0[3] + (s_gc1[3] - s_gc0[3]) * t;
}

int64_t ruu_gfx_tris_draw(int64_t color) {
  if (!fb || s_bt_n < 12) return 0;
  float col[4]; s_unpack(color, col);
  for (int64_t i = 0; i + 11 < s_bt_n; i += 12) {
    float ax = s_bt[i], ay = s_bt[i + 1], au = s_bt[i + 2], av = s_bt[i + 3];
    float bx = s_bt[i + 4], by = s_bt[i + 5], bu = s_bt[i + 6], bv = s_bt[i + 7];
    float cx = s_bt[i + 8], cy = s_bt[i + 9], cu = s_bt[i + 10], cv = s_bt[i + 11];
    float x0 = ax < bx ? ax : bx; if (cx < x0) x0 = cx;
    float x1 = ax > bx ? ax : bx; if (cx > x1) x1 = cx;
    float y0 = ay < by ? ay : by; if (cy < y0) y0 = cy;
    float y1 = ay > by ? ay : by; if (cy > y1) y1 = cy;
    int64_t ix0 = (int64_t)x0, ix1 = (int64_t)(x1 + 0.999f), iy0 = (int64_t)y0, iy1 = (int64_t)(y1 + 0.999f);
    float d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (d == 0.0f) continue;
    for (int64_t y = iy0; y <= iy1; y++) {
      for (int64_t x = ix0; x <= ix1; x++) {
        float px = (float)x + 0.5f, py = (float)y + 0.5f;
        float s1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
        float s2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
        float s3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
        if (!((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0))) continue;
        // barycentric interpolation of uv
        float la = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / d;
        float lb = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / d;
        float lc = 1.0f - la - lb;
        float fu = la * au + lb * bu + lc * cu;
        float fv = la * av + lb * bv + lc * cv;
        float sh[4]; s_shade(px, py, fu, fv, col, sh);
        s_blend_px(x, y, sh[0], sh[1], sh[2], sh[3]);
      }
    }
  }
  return 1;
}

// ---- Named image slots (mirror of the device image textures): commit copies
// the staging buffer into a slot; draw reproduces comp::blit_img_scaled's
// corner-aligned bilinear mapping exactly (same fixed-point math).
int64_t ruu_gfx_img_begin(int64_t w, int64_t h) { return ruu_gfx_tex_init(w, h); }
void ruu_gfx_img_set(int64_t x, int64_t y, int64_t v) { ruu_gfx_tex_set(x, y, v); }
int64_t ruu_gfx_img_commit(void) {
  if (!s_tx || s_tx_w <= 0 || s_imgs_n >= 64) return 0;
  unsigned char* cp = (unsigned char*)malloc((size_t)s_tx_w * (size_t)s_tx_h * 4);
  if (!cp) return 0;
  memcpy(cp, s_tx, (size_t)s_tx_w * (size_t)s_tx_h * 4);
  s_imgs[s_imgs_n].px = cp;
  s_imgs[s_imgs_n].w = s_tx_w;
  s_imgs[s_imgs_n].h = s_tx_h;
  s_imgs_n++;
  return s_imgs_n; // device returns the GL texture id (>0); slots are 1-based
}
void ruu_gfx_img_free(int64_t id) {
  if (id < 1 || id > s_imgs_n) return;
  free(s_imgs[id - 1].px); s_imgs[id - 1].px = 0;
}
static uint32_t s_img_texel(SImg* im, int64_t x, int64_t y) {
  if (x < 0) x = 0; if (y < 0) y = 0;
  if (x >= im->w) x = im->w - 1; if (y >= im->h) y = im->h - 1;
  unsigned char* p = im->px + ((size_t)y * (size_t)im->w + (size_t)x) * 4;
  return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}
int64_t ruu_gfx_img_draw(int64_t id, int64_t iw, int64_t ih, int64_t dx, int64_t dy, int64_t dw, int64_t dh) {
  if (!fb || id < 1 || id > s_imgs_n || dw <= 1 || dh <= 1) return 0;
  SImg* im = &s_imgs[id - 1];
  if (!im->px || im->w != iw || im->h != ih) return 0;
  for (int64_t py = 0; py < dh; py++) {
    int64_t fy = py * (ih - 1) * 65536 / (dh - 1);
    for (int64_t px = 0; px < dw; px++) {
      int64_t fx = px * (iw - 1) * 65536 / (dw - 1);
      // same bilerp as comp::bilerp
      int64_t x0 = fx / 65536, y0 = fy / 65536;
      int64_t x1 = x0 + 1, y1 = y0 + 1;
      if (x1 >= iw) x1 = iw - 1;
      if (y1 >= ih) y1 = ih - 1;
      uint64_t wx = (uint64_t)(fx % 65536), wy = (uint64_t)(fy % 65536);
      uint32_t c00 = s_img_texel(im, x0, y0), c10 = s_img_texel(im, x1, y0), c01 = s_img_texel(im, x0, y1), c11 = s_img_texel(im, x1, y1);
      uint64_t w00 = (65536 - wx) * (65536 - wy), w10 = wx * (65536 - wy), w01 = (65536 - wx) * wy, w11 = wx * wy;
      uint32_t out = 0;
      for (int sh = 0; sh < 32; sh += 8) {
        uint64_t ch0 = (c00 >> sh) & 255, ch1 = (c10 >> sh) & 255, ch2 = (c01 >> sh) & 255, ch3 = (c11 >> sh) & 255;
        uint64_t v = (ch0 * w00 + ch1 * w10 + ch2 * w01 + ch3 * w11 + 2147483648ULL) / 4294967296ULL;
        out |= ((uint32_t)v) << sh;
      }
      float col[4]; s_unpack(out, col);
      s_blend_px(dx + px, dy + py, col[0], col[1], col[2], col[3]);
    }
  }
  return 1;
}

int64_t ruu_gfx_blur(int64_t x, int64_t y, int64_t w, int64_t h, int64_t radius) {
  if (!fb || w <= 0 || h <= 0 || radius <= 0) return 0;
  if (x < 0) { w += x; x = 0; } if (y < 0) { h += y; y = 0; }
  if (x + w > fw) w = fw - x; if (y + h > fh) h = fh - y;
  if (w <= 0 || h <= 0) return 0;
  // same 9-tap gaussian as the device shader: spacing radius/4, sigma
  // radius/3, weights are the same radius-independent literals. Two passes.
  float spacing = (float)radius / 4.0f;
  static const float WT[5] = { 0.2993720f, 0.2259780f, 0.0971920f, 0.0238180f, 0.0033260f };
  unsigned char* tmp = (unsigned char*)malloc((size_t)w * h * 4);
  if (!tmp) return 0;
  for (int pass = 0; pass < 2; pass++) {
    for (int64_t r = 0; r < h; r++) {
      for (int64_t c = 0; c < w; c++) {
        float acc[4] = { 0, 0, 0, 0 };
        for (int tap = -4; tap <= 4; tap++) {
          int at = tap < 0 ? -tap : tap;
          // GL_LINEAR at a fractional offset: lerp between the two nearest
          // texels (CLAMP_TO_EDGE), matching the device blur tap-for-tap.
          float toff = (float)tap * spacing;
          float fl = floorf(toff);
          int64_t i0 = (int64_t)fl;
          float fr = toff - fl;
          int64_t sc0 = c, sr0 = r, sc1 = c, sr1 = r;
          if (pass == 0) { sc0 = c + i0; sc1 = sc0 + 1; } else { sr0 = r + i0; sr1 = sr0 + 1; }
          if (sc0 < 0) sc0 = 0; if (sc0 >= w) sc0 = w - 1;
          if (sc1 < 0) sc1 = 0; if (sc1 >= w) sc1 = w - 1;
          if (sr0 < 0) sr0 = 0; if (sr0 >= h) sr0 = h - 1;
          if (sr1 < 0) sr1 = 0; if (sr1 >= h) sr1 = h - 1;
          unsigned char* p0 = pass == 0 ? fb + ((y + sr0) * fw + (x + sc0)) * 4 : tmp + (sr0 * w + sc0) * 4;
          unsigned char* p1 = pass == 0 ? fb + ((y + sr1) * fw + (x + sc1)) * 4 : tmp + (sr1 * w + sc1) * 4;
          for (int ch = 0; ch < 4; ch++) acc[ch] += (p0[ch] * (1.0f - fr) + p1[ch] * fr) * WT[at];
        }
        if (pass == 1 && (x + c < s_cx0 || y + r < s_cy0 || x + c >= s_cx1 || y + r >= s_cy1)) continue;
        unsigned char* q = pass == 0 ? tmp + (r * w + c) * 4 : fb + ((y + r) * fw + (x + c)) * 4;
        q[0] = (unsigned char)(acc[0] + 0.5f); q[1] = (unsigned char)(acc[1] + 0.5f);
        q[2] = (unsigned char)(acc[2] + 0.5f); q[3] = (unsigned char)(acc[3] + 0.5f);
      }
    }
  }
  free(tmp);
  return 1;
}

int64_t ruu_gfx_read_px(int64_t x, int64_t y) { return ruu_gfx_fb_get(x, y); }

// Host mirror of the device resolve FBO: when the flag is on, all drawing and
// readbacks target a second full-size buffer and ruu_gfx_resolve_present
// (hooked into ruu_gfx_swap) copies it back to the real fb. Same contract as
// the device path: identical output, readbacks always well-defined. Call
// set_resolve AFTER ruu_gfx_fb_init and do not re-init the fb while it is on.
static unsigned char* s_main_fb = 0;
static int s_resolve = 0;
void ruu_gfx_set_resolve(int64_t v) {
  v = v ? 1 : 0;
  if (v == s_resolve) return;
  if (v) {
    if (!fb) return;
    unsigned char* nb = (unsigned char*)malloc((size_t)fw * (size_t)fh * 4);
    if (!nb) return;
    memcpy(nb, fb, (size_t)fw * (size_t)fh * 4);
    s_main_fb = fb;
    fb = nb;
    s_resolve = 1;
  } else {
    if (s_main_fb) { free(fb); fb = s_main_fb; s_main_fb = 0; }
    s_resolve = 0;
  }
}
int64_t ruu_gfx_resolve(void) { return (int64_t)s_resolve; }
void ruu_gfx_resolve_present(void) {
  if (!s_resolve || !fb || !s_main_fb) return;
  memcpy(s_main_fb, fb, (size_t)fw * (size_t)fh * 4);
}

// ---- Fringe AA, host mirror of the device glue: same 3-float vertex layout
// (x, y, dc), same point-sampled triangle fill, coverage = clamp(dc) applied
// to the blend alpha with the CPU-style (x+127)/255 rounding.
static float* s_fg = 0;
static int64_t s_fg_n = 0, s_fg_cap = 0;
void ruu_gfx_fringe_clear(void) { s_fg_n = 0; }
int64_t ruu_gfx_fringe_count(void) { return s_fg_n / 27; }
static void s_fringe_grow(int64_t need) {
  if (s_fg_n + need > s_fg_cap) {
    int64_t nc = s_fg_cap ? s_fg_cap * 2 : 8192;
    while (nc < s_fg_n + need) nc *= 2;
    float* nb = (float*)realloc(s_fg, (size_t)nc * sizeof(float));
    if (!nb) return;
    s_fg = nb; s_fg_cap = nc;
  }
}
void ruu_gfx_fringe_add(int64_t x1, int64_t y1, int64_t s1, int64_t a1, int64_t b1, int64_t t1, int64_t u1, int64_t v1, int64_t w1,
                        int64_t x2, int64_t y2, int64_t s2, int64_t a2, int64_t b2, int64_t t2, int64_t u2, int64_t v2, int64_t w2,
                        int64_t x3, int64_t y3, int64_t s3, int64_t a3, int64_t b3, int64_t t3, int64_t u3, int64_t v3, int64_t w3) {
  s_fringe_grow(27);
  if (!s_fg) return;
  float* p = s_fg + s_fg_n;
  p[0] = (float)x1 / 256.0f; p[1] = (float)y1 / 256.0f; p[2] = (float)s1 / 256.0f; p[3] = (float)a1 / 256.0f; p[4] = (float)b1 / 256.0f; p[5] = (float)t1 / 256.0f; p[6] = (float)u1 / 256.0f; p[7] = (float)v1 / 256.0f; p[8] = (float)w1 / 256.0f;
  p[9] = (float)x2 / 256.0f; p[10] = (float)y2 / 256.0f; p[11] = (float)s2 / 256.0f; p[12] = (float)a2 / 256.0f; p[13] = (float)b2 / 256.0f; p[14] = (float)t2 / 256.0f; p[15] = (float)u2 / 256.0f; p[16] = (float)v2 / 256.0f; p[17] = (float)w2 / 256.0f;
  p[18] = (float)x3 / 256.0f; p[19] = (float)y3 / 256.0f; p[20] = (float)s3 / 256.0f; p[21] = (float)a3 / 256.0f; p[22] = (float)b3 / 256.0f; p[23] = (float)t3 / 256.0f; p[24] = (float)u3 / 256.0f; p[25] = (float)v3 / 256.0f; p[26] = (float)w3 / 256.0f;
  s_fg_n += 27;
}

int64_t ruu_gfx_fringe_draw(int64_t color) {
  if (!fb || s_fg_n < 27) return 0;
  float col[4]; s_unpack(color, col);
  int saved_style = s_style;
  if (s_style == 3) s_style = 0; // texture style: fringe as solid, like the device shader
  for (int64_t i = 0; i + 26 < s_fg_n; i += 27) {
    float ax = s_fg[i], ay = s_fg[i + 1], asd = s_fg[i + 2], anx = s_fg[i + 3], any = s_fg[i + 4], asd2 = s_fg[i + 5], anx2 = s_fg[i + 6], any2 = s_fg[i + 7], acj = s_fg[i + 8];
    float bx = s_fg[i + 9], by = s_fg[i + 10], bsd = s_fg[i + 11], bnx = s_fg[i + 12], bny = s_fg[i + 13], bsd2 = s_fg[i + 14], bnx2 = s_fg[i + 15], bny2 = s_fg[i + 16], bcj = s_fg[i + 17];
    float cx = s_fg[i + 18], cy = s_fg[i + 19], csd = s_fg[i + 20], cnx = s_fg[i + 21], cny = s_fg[i + 22], csd2 = s_fg[i + 23], cnx2 = s_fg[i + 24], cny2 = s_fg[i + 25], ccj = s_fg[i + 26];
    float x0 = ax < bx ? ax : bx; if (cx < x0) x0 = cx;
    float x1 = ax > bx ? ax : bx; if (cx > x1) x1 = cx;
    float y0 = ay < by ? ay : by; if (cy < y0) y0 = cy;
    float y1 = ay > by ? ay : by; if (cy > y1) y1 = cy;
    int64_t ix0 = (int64_t)x0, ix1 = (int64_t)(x1 + 0.999f), iy0 = (int64_t)y0, iy1 = (int64_t)(y1 + 0.999f);
    float d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (d == 0.0f) continue;
    for (int64_t y = iy0; y <= iy1; y++) {
      for (int64_t x = ix0; x <= ix1; x++) {
        float px = (float)x + 0.5f, py = (float)y + 0.5f;
        float s1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
        float s2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
        float s3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
        if (!((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0))) continue;
        float la = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / d;
        float lb = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / d;
        float lc = 1.0f - la - lb;
        float sdp = la * asd + lb * bsd + lc * csd;
        float nxp = la * anx + lb * bnx + lc * cnx;
        float nyp = la * any + lb * bny + lc * cny;
        float sdp2 = la * asd2 + lb * bsd2 + lc * csd2;
        float nxp2 = la * anx2 + lb * bnx2 + lc * cnx2;
        float nyp2 = la * any2 + lb * bny2 + lc * cny2;
        float cjp = la * acj + lb * bcj + lc * ccj;
        int convex = cjp >= 0.0f;
        // The CPU filler's 4x4 subpixel-center tap count (paths::fill,
        // SUB=4), against the two corner lines (AND convex / OR reflex),
        // tie-inclusive like the CPU span rounding.
        int cnt = 0;
        for (int sy = 0; sy < 4; sy++) for (int sx = 0; sx < 4; sx++) {
          float ox = -0.375f + 0.25f * (float)sx, oy = -0.375f + 0.25f * (float)sy;
          int i1 = sdp + ox * nxp + oy * nyp < 0.001f;
          int i2 = sdp2 + ox * nxp2 + oy * nyp2 < 0.001f;
          if (convex ? (i1 && i2) : (i1 || i2)) cnt++;
        }
        if (cnt <= 0) continue;
        float sh[4]; s_shade(px, py, 0.0f, 0.0f, col, sh);
        s_blend_px(x, y, sh[0], sh[1], sh[2], sh[3] * ((float)cnt / 16.0f));
      }
    }
  }
  s_style = saved_style;
  return 1;
}

// MSAA is a device EGL concept; the host shim has no multisampling.
void ruu_gfx_set_msaa(int64_t v) { (void)v; }
int64_t ruu_gfx_msaa(void) { return 0; }

void ruu_gfx_vsync(int64_t on) { (void)on; }

// A microsecond monotonic clock for the app's own frame stamps. time::now_millis is whole
// milliseconds and every region of a frame that matters here is a fraction of one, so a region
// timed with the millisecond clock reads zero.
long long ruu_now_us(void) {
  struct timespec ts;
  if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0) return 0;
  return (long long)ts.tv_sec * 1000000LL + (long long)(ts.tv_nsec / 1000);
}
