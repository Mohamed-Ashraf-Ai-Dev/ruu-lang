// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Dump the shim's framebuffer as a binary PPM, so the Ruu bench can prove the
// pixels it drew are the pixels the C bench drew. A Ruu `string` parameter
// arrives on this side as (pointer, byte length); see docs/C_ABI.md.
#include <stdint.h>
#include <stdio.h>

int64_t ruu_gfx_fb_get(int64_t x, int64_t y);

int64_t bench_dump_fb(const char* path, size_t n, int64_t w, int64_t h) {
  (void)n;
  FILE* f = fopen(path, "wb");
  if (!f) return 0;
  fprintf(f, "P6\n%lld %lld\n255\n", (long long)w, (long long)h);
  for (int64_t y = 0; y < h; y++) {
    for (int64_t x = 0; x < w; x++) {
      int64_t v = ruu_gfx_fb_get(x, y);
      unsigned char px[3] = {(unsigned char)((v >> 24) & 255), (unsigned char)((v >> 16) & 255), (unsigned char)((v >> 8) & 255)};
      fwrite(px, 1, 3, f);
    }
  }
  fclose(f);
  return 1;
}
