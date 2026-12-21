/* Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE. */
#include <stdint.h>
#include <stddef.h>
int32_t mylib_add(int32_t a, int32_t b) { return a + b; }
int64_t mylib_mul64(int64_t a, int64_t b) { return a * b; }
uint8_t mylib_u8(uint8_t a) { return (uint8_t)(a + 200); }
int16_t mylib_neg16(int16_t a) { return (int16_t)-a; }
uint32_t mylib_u32max(void) { return 4294967295u; }
uint64_t mylib_u64big(void) { return 18446744073709551615ull; }
double mylib_hyp(double a, double b) { return a * a + b * b; }
float mylib_half(float a) { return a / 2.0f; }
uint8_t mylib_is_even(int32_t a) { return (a % 2) == 0; }
uint8_t mylib_bad_bool(void) { return 7; }
int64_t mylib_len(const char* s, size_t n) { int64_t c = 0; for (size_t i = 0; i < n; i++) c += (unsigned char)s[i]; return c + (int64_t)n * 1000; }
static int counter;
void mylib_bump(int32_t by) { counter += by; }
int32_t mylib_counter(void) { return counter; }

/* A C function whose whole string interface is ONE `const char*` with no length: the shape a
   `cstr` parameter exists for. sqlite3_complete, sqlite3_open, strcmp and every "give me the
   text" C API look like this. */
int64_t mylib_strlen(const char* s) {
  int64_t n = 0;
  while (s && s[n]) n++;
  return n;
}
