// Calls per helper, counted by wrapping every reference from program.o to the runtime and to libc.
// Link with -Wl,--wrap=<symbol> for each; the real definition is reached as __real_<symbol>.
#include <stdint.h>
#include <stdio.h>
static long long c_intop, c_check_index, c_free, c_concat, c_cast, c_tls, c_alloc, c_neg;
int64_t __real_ruu_rt_intop(int32_t, int64_t, int64_t, const char*, const char*, int32_t, int32_t);
int64_t __real_ruu_rt_check_index(int64_t, int64_t, const char*, int32_t, int32_t);
void    __real_ruu_rt_free(void*);
char*   __real_ruu_rt_concat(const char*, const char*);
int64_t __real_ruu_rt_cast(int64_t, const char*, const char*, const char*, int32_t, int32_t);
void*   __real___tls_get_addr(void*);
void*   __real_ruu_rt_alloc(uint64_t);
int64_t __real_ruu_rt_neg(int64_t, const char*, const char*, int32_t, int32_t);
void    __real_ruu_rt_trap(const char*, int32_t, int32_t, const char*, const char*);
int64_t __wrap_ruu_rt_intop(int32_t op, int64_t a, int64_t b, const char* ty, const char* f, int32_t l, int32_t c) {
  c_intop++; return __real_ruu_rt_intop(op, a, b, ty, f, l, c);
}
int64_t __wrap_ruu_rt_check_index(int64_t i, int64_t n, const char* f, int32_t l, int32_t c) {
  c_check_index++; return __real_ruu_rt_check_index(i, n, f, l, c);
}
void __wrap_ruu_rt_free(void* p) { c_free++; __real_ruu_rt_free(p); }
char* __wrap_ruu_rt_concat(const char* a, const char* b) { c_concat++; return __real_ruu_rt_concat(a, b); }
int64_t __wrap_ruu_rt_cast(int64_t v, const char* fr, const char* to, const char* f, int32_t l, int32_t c) {
  c_cast++; return __real_ruu_rt_cast(v, fr, to, f, l, c);
}
void* __wrap___tls_get_addr(void* ti) { c_tls++; return __real___tls_get_addr(ti); }
void* __wrap_ruu_rt_alloc(uint64_t n) { c_alloc++; return __real_ruu_rt_alloc(n); }
int64_t __wrap_ruu_rt_neg(int64_t a, const char* ty, const char* f, int32_t l, int32_t c) { c_neg++; return __real_ruu_rt_neg(a, ty, f, l, c); }
__attribute__((destructor)) static void report(void) {
  fprintf(stderr, "COUNTS intop=%lld check_index=%lld free=%lld concat=%lld cast=%lld tls=%lld alloc=%lld neg=%lld\n",
          c_intop, c_check_index, c_free, c_concat, c_cast, c_tls, c_alloc, c_neg);
}
