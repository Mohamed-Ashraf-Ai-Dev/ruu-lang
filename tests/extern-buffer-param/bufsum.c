#include <stdint.h>
/* Reads the caller's buffer in place: the element pointer and the element count are the whole
   interface, so a copy would be invisible here and a wrong length would not be. */
int64_t ruu_test_bufsum(const int64_t* p, int64_t n) {
  int64_t s = 0;
  for (int64_t i = 0; i < n; i++) s += p[i];
  return s;
}
