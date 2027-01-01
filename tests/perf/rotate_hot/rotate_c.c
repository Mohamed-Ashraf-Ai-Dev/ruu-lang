// Does the Vec's 8-byte slot cost the rotate anything? Three layouts, same transform, same access
// pattern, one binary each:
//   u32_400  4-byte elements, row stride 400   -> 640 KB   (what C's twin does)
//   u32_800  4-byte elements, row stride 800   -> 1.28 MB  (same FOOTPRINT as the Vec, 4-byte access)
//   u64_400  8-byte elements, row stride 400   -> 1.28 MB  (what Ruu's Vec<uint32> actually is)
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#define W 400
#define H 400
#if defined(U64)
static uint64_t buf[W*H];
#define STRIDE W
#define GET(i) ((uint32_t)buf[(i)])
#define PUT(i, v) (buf[(i)] = (uint64_t)(v))
#elif defined(WIDE)
static uint32_t buf[W*2*H];
#define STRIDE (W*2)
#define GET(i) (buf[(i)])
#define PUT(i, v) (buf[(i)] = (v))
#else
static uint32_t buf[W*H];
#define STRIDE W
#define GET(i) (buf[(i)])
#define PUT(i, v) (buf[(i)] = (v))
#endif
int main(int argc, char** argv) {
  long n = argc > 1 ? atol(argv[1]) : 500;
  const long size = 30, hs = 15, hd = 21, side = 43;
  const long cosfp = 46341, sinfp = 46341;
  const long dx = 200, dy = 200;
  for (long y = 0; y < H; y++) for (long x = 0; x < STRIDE; x++) PUT(y*(long)STRIDE + x, 0x0d0f13ffu);
  long iters = 0;
  for (long k = 0; k < n; k++) {
    for (long j = 0; j < side; j++) {
      long oy = j - hd;
      for (long i = 0; i < side; i++) {
        long ox = i - hd;
        long fx = ox * cosfp + oy * sinfp + hs * 65536;
        long fy = -ox * sinfp + oy * cosfp + hs * 65536;
        long x0 = fx >> 16, y0 = fy >> 16;
        uint32_t v = 0xff000000u;
        if (x0 >= 0 && y0 >= 0 && x0 < size && y0 < size) v = GET((y0 + 0) * (long)STRIDE + x0);
        PUT((dy + j) * (long)STRIDE + (dx + i), v);
        iters++;
      }
    }
  }
  uint64_t s = 0;
  for (long q = 0; q < H*(long)STRIDE; q++) s = (s + GET(q)) % 1000000007u;
  printf("n=%ld sum=%llu iters=%ld\n", n, (unsigned long long)s, iters);
  return 0;
}
