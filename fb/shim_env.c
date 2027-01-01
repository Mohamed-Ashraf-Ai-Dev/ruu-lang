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
// A CANVAS IS A SURFACE, NOT THE ONE BUFFER. fb/fw/fh above are the surface the id-less functions act
// on, and the table below is every surface a program holds, so two canvases keep their own pixels
// instead of the second one re-initialising the first. Selecting is per OPERATION, not per pixel:
// ruu_gfx_fb_use(id) swaps fb/fw/fh once and every function below then works unchanged.
static unsigned char** s_px = 0;
static int64_t* s_pw = 0;
static int64_t* s_ph = 0;
static int64_t s_cap = 0;
static int64_t s_nsurf = 0;
static int64_t s_cur = 0; // 1-based id of the surface fb points at, 0 when there is none
static void ruu_surf_select(int64_t id) {
  if (id < 1 || id > s_nsurf || !s_px[id - 1]) return;
  fb = s_px[id - 1]; fw = s_pw[id - 1]; fh = s_ph[id - 1]; s_cur = id;
}
// The table grows: a cap on how many canvases a program may hold is an artefact of the table, and the
// honest limit is memory. A kit screen that paints a label per widget creates dozens of canvases.
static int ruu_surf_grow(void) {
  int64_t cap = s_cap ? s_cap * 2 : 8;
  unsigned char** px = (unsigned char**)realloc(s_px, (size_t)cap * sizeof(*px));
  if (!px) return 0;
  s_px = px;
  int64_t* pw = (int64_t*)realloc(s_pw, (size_t)cap * sizeof(*pw));
  if (!pw) return 0;
  s_pw = pw;
  int64_t* ph = (int64_t*)realloc(s_ph, (size_t)cap * sizeof(*ph));
  if (!ph) return 0;
  s_ph = ph;
  for (int64_t i = s_cap; i < cap; i++) { s_px[i] = 0; s_pw[i] = 0; s_ph[i] = 0; }
  s_cap = cap;
  return 1;
}
// A new surface, made current. Returns its id, or 0 when the allocation failed.
int64_t ruu_gfx_fb_new_canvas(int64_t w, int64_t h) {
  if (w <= 0 || h <= 0) return 0;
  int64_t id = 0;
  for (int64_t i = 0; i < s_nsurf; i++) if (!s_px[i]) { id = i + 1; break; }
  if (!id) {
    if (s_nsurf >= s_cap && !ruu_surf_grow()) return 0;
    id = ++s_nsurf;
  }
  s_px[id - 1] = (unsigned char*)malloc((size_t)(w * h * 4));
  if (!s_px[id - 1]) return 0;
  s_pw[id - 1] = w; s_ph[id - 1] = h;
  ruu_surf_select(id);
  s_cx0 = 0; s_cy0 = 0; s_cx1 = 1 << 30; s_cy1 = 1 << 30;
  return id;
}
void ruu_gfx_fb_use(int64_t id) { ruu_surf_select(id); }
void ruu_gfx_fb_free(int64_t id) {
  if (id < 1 || id > s_nsurf) return;
  free(s_px[id - 1]); s_px[id - 1] = 0; s_pw[id - 1] = 0; s_ph[id - 1] = 0;
  if (s_cur == id) { s_cur = 0; fb = 0; fw = 0; fh = 0; }
}
// The id-less contract, kept exactly: one surface, re-made in place, 1 on success. The present and
// resolve paths and the two example programs that call this directly still mean "the screen".
static int64_t ruu_gfx_fb_init_inner(int64_t w, int64_t h) {
  free(fb); fb = malloc(w * h * 4); if (!fb) return 0; fw = w; fh = h;
  s_cx0 = 0; s_cy0 = 0; s_cx1 = 1 << 30; s_cy1 = 1 << 30; return 1;
}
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
// The wrapper hands a new Surface in from the UI thread and the render thread adopts it later; on
// the host there is no window to adopt, so the shim records the one thing an app can observe.
void ruu_gfx_set_surface(void* env, void* surf) { (void)env; (void)surf; s_gen++; }
int64_t ruu_gfx_ready(void) { s_up = 1; return 1; }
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
int64_t ruu_gfx_fb_init(int64_t w, int64_t h) {
  if (s_cap < 1 && !ruu_surf_grow()) return 0;
  if (s_nsurf < 1) s_nsurf = 1;
  int64_t ok = ruu_gfx_fb_init_inner(w, h);
  if (!ok) return 0;
  s_px[0] = fb; s_pw[0] = w; s_ph[0] = h; s_cur = 1;
  return 1;
}
void ruu_gfx_fb_fill(int64_t v) { unsigned char* p = fb; for (int64_t i = 0; i < fw * fh; i++) { *p++ = (v >> 24) & 255; *p++ = (v >> 16) & 255; *p++ = (v >> 8) & 255; *p++ = v & 255; } }
void ruu_gfx_fb_set(int64_t x, int64_t y, int64_t v) { if (!fb || x < 0 || y < 0 || x >= fw || y >= fh) return; unsigned char* p = fb + (y * fw + x) * 4; p[0] = (v >> 24) & 255; p[1] = (v >> 16) & 255; p[2] = (v >> 8) & 255; p[3] = v & 255; }
int64_t ruu_gfx_fb_get(int64_t x, int64_t y) { if (!fb || x < 0 || y < 0 || x >= fw || y >= fh) return 0; unsigned char* p = fb + (y * fw + x) * 4; return ((int64_t)p[0] << 24) | ((int64_t)p[1] << 16) | ((int64_t)p[2] << 8) | p[3]; }
#include "../compiler/backend/fbrow/blend_row.h"
void ruu_gfx_fb_blend_row(int64_t x, int64_t y, int64_t len, const unsigned char* src) { ruu_fb_blend_row_impl(fb, fw, fh, x, y, len, src); }

// ---- A SHADOW MASK THAT COMPOSITES IN ONE CALL, WITH plot()'s OWN RULE ---------------------------
// shadow_round_rect composites its cached mask with one plot() call per pixel, and plot() crosses the
// boundary four times: fb_use, fb_get, fb_set, and the blend itself. A 1088x234 card is about 254,000
// such calls a frame, which is 7.7 ms of a 23 ms card. This holds the same mask as bytes and
// composites a rectangle of it in one call.
//
// THE MIX IS plot()'s, NOT THE SPAN'S. plot() goes through gfx's blend() with cover 255, so its alpha
// is (alpha * 255 + 127) / 255, which is alpha; at 255 it writes the source, at 0 it writes nothing,
// and every other channel is (s * a + d * (255 - a) + 127) / 255 on ENCODED values, with the result's
// alpha set to 255. ruu_gfx_fb_blend_row above mixes in LINEAR LIGHT, which is right for a span and
// wrong here: routing the shadow through it would change every shadow pixel while claiming to be a
// speed fix. The two rules are kept apart on purpose, and tests/kit/shadow_row is what holds them
// together - it draws the same shadow through both writers and requires one checksum.
static unsigned char* s_mask = 0;
static int64_t s_mask_w = 0, s_mask_h = 0;
int64_t ruu_gfx_mask_new(int64_t w, int64_t h) {
  if (w <= 0 || h <= 0) return 0;
  if (s_mask && s_mask_w == w && s_mask_h == h) return 1;
  free(s_mask); s_mask = 0; s_mask_w = 0; s_mask_h = 0;
  s_mask = (unsigned char*)malloc((size_t)(w * h * 4));
  if (!s_mask) return 0;
  s_mask_w = w; s_mask_h = h;
  return 1;
}
void ruu_gfx_mask_set(int64_t i, int64_t v) {
  if (!s_mask || i < 0 || i >= s_mask_w * s_mask_h) return;
  unsigned char* p = s_mask + i * 4;
  p[0] = (unsigned char)((v >> 24) & 255);
  p[1] = (unsigned char)((v >> 16) & 255);
  p[2] = (unsigned char)((v >> 8) & 255);
  p[3] = (unsigned char)(v & 255);
}
// Composites the stored mask, whose top-left pixel sits at (x, y), into the framebuffer, cut to the
// canvas clip [cx0, cx1) x [cy0, cy1). gfx only takes this path when the clip is on the pixel grid,
// so the boundary fraction plot() applies at a mid-pixel clip edge does not arise here.
void ruu_gfx_mask_blend(int64_t x, int64_t y, int64_t cx0, int64_t cy0, int64_t cx1, int64_t cy1) {
  if (!fb || !s_mask) return;
  int64_t x0 = x > cx0 ? x : cx0;
  int64_t y0 = y > cy0 ? y : cy0;
  int64_t x1 = x + s_mask_w; if (x1 > cx1) x1 = cx1;
  int64_t y1 = y + s_mask_h; if (y1 > cy1) y1 = cy1;
  if (x0 < 0) x0 = 0;
  if (y0 < 0) y0 = 0;
  if (x1 > fw) x1 = fw;
  if (y1 > fh) y1 = fh;
  if (x1 <= x0 || y1 <= y0) return;
  for (int64_t yy = y0; yy < y1; yy++) {
    unsigned char* d = fb + (yy * fw + x0) * 4;
    const unsigned char* s = s_mask + ((yy - y) * s_mask_w + (x0 - x)) * 4;
    for (int64_t xx = x0; xx < x1; xx++) {
      unsigned sa = s[3];
      if (sa >= 255) { d[0] = s[0]; d[1] = s[1]; d[2] = s[2]; d[3] = 255; }
      else if (sa != 0) {
        d[0] = (unsigned char)((s[0] * sa + d[0] * (255 - sa) + 127) / 255);
        d[1] = (unsigned char)((s[1] * sa + d[1] * (255 - sa) + 127) / 255);
        d[2] = (unsigned char)((s[2] * sa + d[2] * (255 - sa) + 127) / 255);
        d[3] = 255;
      }
      d += 4; s += 4;
    }
  }
}
void ruu_gfx_fb_rect(int64_t x, int64_t y, int64_t w, int64_t h, int64_t v) { if (!fb) return; if (x < 0) { w += x; x = 0; } if (y < 0) { h += y; y = 0; } if (x + w > fw) w = fw - x; if (y + h > fh) h = fh - y; if (w <= 0 || h <= 0) return; for (int64_t r = y; r < y + h; r++) { unsigned char* p = fb + (r * fw + x) * 4; for (int64_t i = 0; i < w; i++) { *p++ = (v >> 24) & 255; *p++ = (v >> 16) & 255; *p++ = (v >> 8) & 255; *p++ = v & 255; } } }
// A span is a row of pixels and every other primitive mixes in linear light, so this does too. It
// lerped the ENCODED values, and one frame then held two rules: over black at a=64 the same
// rgba(200,120,40,64) read (50,30,10) as a rect and (106,61,16) as a disc, which is
// tests/span_blend/main.ruu. The tables and the mix come from blend_row.h, included above, so this
// adds no second copy of them - it stops being the sixth place with its own arithmetic.
//
// The mix is a function of (source channel, destination channel, alpha), and a span carries ONE
// source colour and ONE alpha, so the destination channel is the only variable: one 256-entry table
// per channel, rebuilt only when the (colour, alpha) pair changes, moves the arithmetic to the
// once-per-fill setup and leaves one byte load per channel in the loop.
static unsigned char s_span_tab[3][256];
static unsigned s_span_sr, s_span_sg, s_span_sb, s_span_sa;
static int s_span_tab_valid = 0;
void ruu_gfx_fb_blend_span(int64_t x, int64_t y, int64_t len, int64_t v) {
  if (!fb || len <= 0 || y < 0 || y >= fh) return;
  if (x < 0) { len += x; x = 0; }
  if (x + len > fw) len = fw - x;
  if (len <= 0) return;
  unsigned sa = (unsigned)(v & 255);
  if (sa == 0) return;
  unsigned sr = (unsigned)((v >> 24) & 255), sg = (unsigned)((v >> 16) & 255), sb = (unsigned)((v >> 8) & 255);
  unsigned char* p = fb + (y * fw + x) * 4;
  if (sa >= 255) {
    for (int64_t i = 0; i < len; i++) { p[0] = (unsigned char)sr; p[1] = (unsigned char)sg; p[2] = (unsigned char)sb; p[3] = 255; p += 4; }
    return;
  }
  if (!s_span_tab_valid || s_span_sr != sr || s_span_sg != sg || s_span_sb != sb || s_span_sa != sa) {
    unsigned d = 0;
    while (d < 256) {
      s_span_tab[0][d] = (unsigned char)ruu_mix_channel(sr, d, sa);
      s_span_tab[1][d] = (unsigned char)ruu_mix_channel(sg, d, sa);
      s_span_tab[2][d] = (unsigned char)ruu_mix_channel(sb, d, sa);
      d += 1;
    }
    s_span_sr = sr; s_span_sg = sg; s_span_sb = sb; s_span_sa = sa; s_span_tab_valid = 1;
  }
  for (int64_t i = 0; i < len; i++) {
    p[0] = s_span_tab[0][p[0]];
    p[1] = s_span_tab[1][p[1]];
    p[2] = s_span_tab[2][p[2]];
    p[3] = 255;
    p += 4;
  }
}
int64_t ruu_gfx_blit(int64_t x, int64_t y) {
  (void)x; (void)y;
  const char* bp = getenv("SHIM_FB_DUMP_PATH");
  if (fb && getenv("FB_DUMP")) { FILE* f = fopen(bp && *bp ? bp : "/tmp/fb_dump.ppm", "wb"); fprintf(f, "P6\n%lld %lld\n255\n", (long long)fw, (long long)fh); for (int64_t i = 0; i < fw * fh; i++) fwrite(fb + i * 4, 1, 3, f); fclose(f); }
  return 1;
}
// Scaled blit, mirroring the device path: the canvas (fw x fh) is nearest-neighbour scaled into
// a SHIM_W x SHIM_H surface at (x, y) with size (dw, dh), and the dump is that surface, so a
// host run at SHIM_W=1080 SHIM_H=2400 shows exactly the picture a phone of that size shows.
//
// THE FILTER IS AN ARGUMENT, and the host implements both so the difference can be seen in pixels:
// with `linear` the sample is bilinear - the four nearest source pixels weighted by the fractional
// position of the destination pixel's centre - which is what the GLES present does with
// RUU_GL_LINEAR. Without it, nearest, which is what this call always did. Both use the same source
// coordinate rule, so the two dumps differ in the filter and in nothing else.
static int64_t ruu_gfx_blit_rect_impl(int64_t x, int64_t y, int64_t dw, int64_t dh, int64_t linear) {
  s_up = 1;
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
    for (int64_t c = 0; c < dw; c++) {
      int64_t dx = x + c;
      if (dx < 0 || dx >= s_sw) continue;
      unsigned char* dst = s_surf + (dy * s_sw + dx) * 4;
      if (!linear) {
        int64_t sy = (r * fh) / dh;
        int64_t sx = (c * fw) / dw;
        if (sy < 0 || sy >= fh || sx < 0 || sx >= fw) continue;
        unsigned char* src = fb + (sy * fw + sx) * 4;
        dst[0] = src[0]; dst[1] = src[1]; dst[2] = src[2]; dst[3] = 255;
        continue;
      }
      // The centre of destination pixel c, in 16.16 source coordinates: ((2c + 1) * fw * 32768)/dw - 32768.
      int64_t fx = ((2 * c + 1) * fw * 32768) / dw - 32768;
      int64_t fy = ((2 * r + 1) * fh * 32768) / dh - 32768;
      int64_t x0 = fx >> 16, y0 = fy >> 16;
      int64_t wx = fx & 0xffff, wy = fy & 0xffff;
      if (x0 < 0) { x0 = 0; wx = 0; }
      if (y0 < 0) { y0 = 0; wy = 0; }
      int64_t x1 = x0 + 1, y1 = y0 + 1;
      if (x1 >= fw) { x1 = fw - 1; x0 = fw - 1; wx = 0; }
      if (y1 >= fh) { y1 = fh - 1; y0 = fh - 1; wy = 0; }
      const unsigned char* p00 = fb + (y0 * fw + x0) * 4;
      const unsigned char* p10 = fb + (y0 * fw + x1) * 4;
      const unsigned char* p01 = fb + (y1 * fw + x0) * 4;
      const unsigned char* p11 = fb + (y1 * fw + x1) * 4;
      for (int k = 0; k < 3; k++) {
        int64_t top = (int64_t)p00[k] * (65536 - wx) + (int64_t)p10[k] * wx;
        int64_t bot = (int64_t)p01[k] * (65536 - wx) + (int64_t)p11[k] * wx;
        dst[k] = (unsigned char)((top * (65536 - wy) + bot * wy) >> 32);
      }
      dst[3] = 255;
    }
  }
  // Written to a temp file and renamed, so a dump is never half a file when the run is killed.
  //
  // FB_DUMP_RGBA writes a PAM (P7) with four channels instead of a PPM's three, because the PPM cannot
  // carry ALPHA and a gate that compares PPMs therefore cannot see an alpha defect at all. A present
  // that wrote alpha 254 instead of 255 passed both of this project's seam gates until this existed.
  if (getenv("FB_DUMP_RGBA")) {
    const char* dp = getenv("SHIM_FB_DUMP_PATH");
    const char* path = dp && *dp ? dp : "/tmp/fb_dump.pam";
    char tmp[512];
    snprintf(tmp, sizeof tmp, "%s.tmp", path);
    FILE* f = fopen(tmp, "wb");
    if (f) {
      fprintf(f, "P7\nWIDTH %lld\nHEIGHT %lld\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n", (long long)s_sw, (long long)s_sh);
      fwrite(s_surf, 1, (size_t)(s_sw * s_sh * 4), f);
      fclose(f);
      rename(tmp, path);
    }
  }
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
// The two names a program sees: NEAREST is what this call always did, so every existing present is
// unchanged; the filtered one is what a logical-size canvas scaled up asks for.
int64_t ruu_gfx_blit_rect(int64_t x, int64_t y, int64_t dw, int64_t dh) { return ruu_gfx_blit_rect_impl(x, y, dw, dh, 0); }
int64_t ruu_gfx_blit_rect_filtered(int64_t x, int64_t y, int64_t dw, int64_t dh, int64_t linear) { return ruu_gfx_blit_rect_impl(x, y, dw, dh, linear); }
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
void ruu_gfx_sleep(int64_t ms) { struct timespec ts; ts.tv_sec = ms / 1000; ts.tv_nsec = (ms % 1000) * 1000000L; nanosleep(&ts, 0); }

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
  // COVERAGE IS A FRACTION OF AREA, AND AREA IS LIGHT. This seam mixed the ENCODED values, and it
  // was the last copy of the blend still doing so after the Ruu rasterizers and blend_row.h moved:
  // a glyph drawn as an atlas quad comes through here, and the same glyph blitted through the canvas
  // path goes through ruu_fb_blend_row_impl, so the two paths disagreed by up to 56 levels on every
  // partly covered pixel. It uses the same tables and the same arithmetic as the row blend, which
  // are included above from blend_row.h, so the two cannot drift.
  if (sa >= 255) { p[0] = (unsigned char)sr; p[1] = (unsigned char)sg; p[2] = (unsigned char)sb; p[3] = 255; return; }
  p[0] = (unsigned char)ruu_mix_channel(sr, p[0], sa);
  p[1] = (unsigned char)ruu_mix_channel(sg, p[1], sa);
  p[2] = (unsigned char)ruu_mix_channel(sb, p[2], sa);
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
