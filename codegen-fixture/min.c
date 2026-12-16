#include <stdint.h>
#include <stdio.h>
int main(void) {
  const int32_t size = 30, cosfp = 46341, sinfp = 46341, side = 43;
  const int32_t hs = size / 2, hd = side / 2;
  uint64_t acc = 0;
  for (int64_t k = 0; k < 20000; k++) {
    int32_t ii = (int32_t)(k % 43);
    int32_t j = (int32_t)((k / 43) % 43);
    int64_t ox = (int64_t)(ii - hd), oy = (int64_t)(j - hd);
    int64_t fx = ox * cosfp + oy * sinfp + (int64_t)hs * 65536;
    int64_t fy = -ox * sinfp + oy * cosfp + (int64_t)hs * 65536;
    int32_t x0 = (int32_t)(fx >> 16), y0 = (int32_t)(fy >> 16);
    uint32_t val = 0xff000000u;
    if (x0 < 0 || y0 < 0 || x0 >= size || y0 >= size) val = 0xff000000u;
    else val = (uint32_t)(x0 * 7 + y0 * 3);
    acc += val;
  }
  printf("%lld\n", (long long)acc);
  return 0;
}
