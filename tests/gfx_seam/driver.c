// the same nine-call sequence the JS seam host replays: a surface, a fill, a rect, two pixels, a span,
// and both presents. The surface it produces is dumped as a PPM by the shim's own FB_DUMP path, so the
// comparison is the same file format on both sides.
#include <stdint.h>
#include <stdio.h>
int64_t ruu_gfx_fb_init(int64_t w, int64_t h);
int64_t ruu_gfx_fb_new_canvas(int64_t w, int64_t h);
void ruu_gfx_fb_use(int64_t id);
void ruu_gfx_fb_fill(int64_t v);
int64_t ruu_gfx_fb_get(int64_t x, int64_t y);
void ruu_gfx_fb_set(int64_t x, int64_t y, int64_t v);
void ruu_gfx_fb_rect(int64_t x, int64_t y, int64_t w, int64_t h, int64_t v);
void ruu_gfx_fb_blend_span(int64_t x, int64_t y, int64_t len, int64_t v);
int64_t ruu_gfx_blit_rect_filtered(int64_t x, int64_t y, int64_t w, int64_t h, int64_t linear);
int main(void) {
  ruu_gfx_fb_init(64, 48);
  ruu_gfx_fb_fill(0x11223344LL);
  ruu_gfx_fb_rect(4, 4, 20, 10, 0xFFFFFFFFLL);
  ruu_gfx_fb_rect(-5, 40, 30, 20, 0x00FF00FFLL);   // clipped on two edges
  ruu_gfx_fb_set(1, 1, 0x0A0B0CFFLL);
  ruu_gfx_fb_set(200, 200, 0xDEADBEEFLL);          // out of bounds: must be ignored
  ruu_gfx_fb_blend_span(0, 2, 30, 0x804020C0LL);   // translucent span
  ruu_gfx_fb_blend_span(50, 3, 30, 0x804020C0LL);  // clipped at the right edge
  ruu_gfx_fb_blend_span(0, 4, 10, 0x102030FFLL);   // opaque span
  int64_t g = ruu_gfx_fb_get(1, 1);
  printf("get11=%lld\n", (long long)g);
  ruu_gfx_blit_rect_filtered(0, 0, 64, 48, 0);     // nearest present
  ruu_gfx_blit_rect_filtered(0, 0, 64, 48, 1);     // bilinear present, same size
  int64_t id2 = ruu_gfx_fb_new_canvas(32, 24);
  ruu_gfx_fb_fill(0x55667788LL);
  ruu_gfx_fb_set(3, 3, 0x010203FFLL);
  printf("surface2=%lld get33=%lld\n", (long long)id2, (long long)ruu_gfx_fb_get(3, 3));
  ruu_gfx_fb_use(1);
  printf("back=%lld get11b=%lld\n", (long long)ruu_gfx_fb_get(1, 1), (long long)ruu_gfx_fb_get(2, 2));
  return 0;
}
