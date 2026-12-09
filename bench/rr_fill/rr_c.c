// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The rounded-rect fill of bench/rr_fill/rr.ruu, written in C with the same
// arithmetic, the same blend and the same writes: 66x66 r33 at (10,10) on a
// 1080x2400 canvas, drawn 2000 times. run.mjs builds both, compares the two PPMs
// byte for byte, then reports both times. -O2 on this side, and the Ruu side is
// built with the compiler's own release flags.
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

#define W 1080
#define H 2400
#define N 2000

static uint32_t fb[W * H];

static inline uint32_t alpha_of(uint32_t c) { return c & 255u; }
static inline uint32_t red_of(uint32_t c) { return (c >> 24) & 255u; }
static inline uint32_t green_of(uint32_t c) { return (c >> 16) & 255u; }
static inline uint32_t blue_of(uint32_t c) { return (c >> 8) & 255u; }
static inline uint32_t rgb(uint32_t r, uint32_t g, uint32_t b) { return ((r & 255u) << 24) | ((g & 255u) << 16) | ((b & 255u) << 8) | 255u; }
static inline uint32_t mix_channel(uint32_t s, uint32_t d, uint32_t a) { return (s * a + d * (255u - a) + 127u) / 255u; }

// gfx::blend, operator for operator.
static inline uint32_t blend(uint32_t dst, uint32_t src, uint32_t cover) {
  uint32_t a = (alpha_of(src) * cover + 127u) / 255u;
  if (a >= 255u) return src | 255u;
  if (a == 0u) return dst;
  return rgb(mix_channel(red_of(src), red_of(dst), a), mix_channel(green_of(src), green_of(dst), a), mix_channel(blue_of(src), blue_of(dst), a));
}

// gfx::plot, with the whole canvas as the clip.
static inline void plot(int32_t x, int32_t y, uint32_t color, uint32_t cover) {
  if (cover == 0u) return;
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  fb[y * W + x] = blend(fb[y * W + x], color, cover);
}

static inline double unit_of(double v) {
  if (v < 0.0) return 0.0;
  if (v > 1.0) return 1.0;
  return v;
}
static inline uint32_t cover_of(double v) { return (uint32_t)(unit_of(v) * 255.0 + 0.5); }
static inline double max_f(double a, double b) { return a > b ? a : b; }
static inline double min_f(double a, double b) { return a < b ? a : b; }

// gfx::round_rect_dist.
static inline double rr_dist(double px, double py, int32_t x, int32_t y, int32_t w, int32_t h, int32_t r) {
  double hx = (double)w / 2.0;
  double hy = (double)h / 2.0;
  double ox = px - ((double)x + hx);
  double oy = py - ((double)y + hy);
  double qx = fabs(ox) - (hx - (double)r);
  double qy = fabs(oy) - (hy - (double)r);
  double mx = max_f(qx, 0.0);
  double my = max_f(qy, 0.0);
  double outside = sqrt(mx * mx + my * my);
  double inside = min_f(max_f(qx, qy), 0.0);
  return outside + inside - (double)r;
}

// gfx::stroke_round_rect's whole-box path, which is the path fill_round_rect takes
// for a 66x66 r33 box (a circle in a square: every pixel is rim).
static void fill_rr(int32_t x, int32_t y, int32_t w, int32_t h, int32_t r, uint32_t color) {
  int32_t rr = r < (w < h ? w : h) / 2 ? r : (w < h ? w : h) / 2;
  double t = (double)(w > h ? w : h);
  for (int32_t yy = y; yy < y + h; yy++) {
    for (int32_t xx = x; xx < x + w; xx++) {
      double d = rr_dist((double)xx + 0.5, (double)yy + 0.5, x, y, w, h, rr);
      double outer = unit_of(0.5 - d);
      double inner = unit_of(0.5 + d + t);
      plot(xx, yy, color, cover_of(outer * inner));
    }
  }
}

static double now_us(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (double)ts.tv_sec * 1e6 + (double)ts.tv_nsec / 1e3;
}

static void dump_ppm(const char* path) {
  FILE* f = fopen(path, "wb");
  if (!f) { fprintf(stderr, "cannot write %s\n", path); return; }
  fprintf(f, "P6\n%d %d\n255\n", W, H);
  for (int i = 0; i < W * H; i++) {
    unsigned char px[3] = {(unsigned char)(fb[i] >> 24), (unsigned char)(fb[i] >> 16), (unsigned char)(fb[i] >> 8)};
    fwrite(px, 1, 3, f);
  }
  fclose(f);
}

int main(void) {
  for (int i = 0; i < W * H; i++) fb[i] = 0x000000ffu;  // the shim's fb_fill(255)
  for (int i = 0; i < 50; i++) fill_rr(10, 10, 66, 66, 33, 0xc8283cffu);
  double t0 = now_us();
  for (int i = 0; i < N; i++) fill_rr(10, 10, 66, 66, 33, 0xc8283cffu);
  double t1 = now_us();
  long long us = (long long)((t1 - t0) / (double)N + 0.5);
  printf("BENCH rr_fill_us %lld\n", us);
  printf("BENCH rr_fill_ns_per_px %lld\n", (long long)((t1 - t0) * 1000.0 / ((double)N * 4356.0) + 0.5));
  for (int i = 0; i < W * H; i++) fb[i] = 0x000000ffu;
  fill_rr(10, 10, 66, 66, 33, 0xc8283cffu);
  dump_ppm("/tmp/rr_c.ppm");
  return 0;
}
