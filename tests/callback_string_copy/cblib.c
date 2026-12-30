#include <stdint.h>
/* Calls the callback `times` times with the same buffer. The callback receives (pointer, length);
 * the pointer is not NUL-terminated and belongs to this library. */
int64_t cb_call_n(int64_t (*cb)(const char*, int64_t), const char* s, int64_t slen, int64_t times) {
  int64_t t = 0;
  for (int64_t i = 0; i < times; i++) t += cb(s, slen);
  return t;
}
