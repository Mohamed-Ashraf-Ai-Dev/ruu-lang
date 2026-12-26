/* Baseline: a tight loop of integer arithmetic in C (gcc -O2).
   Same work as bench/kernels/arith_int.ruu: two independent Park-Miller chains. */
#include <stdio.h>
#include <stdint.h>
#include <string.h>

int main(int argc, char **argv) {
  uint64_t n = 200000000ULL;
  for (int i = 1; i < argc; i++) if (strcmp(argv[i], "quick") == 0) n = 20000000ULL;
  uint64_t x = 123456789ULL, y = 987654321ULL;
  for (uint64_t i = 0; i < n; i++) {
    x = (x + 1ULL) % 2147483647ULL;
    y = (y * 48271ULL) % 2147483647ULL;
  }
  printf("RESULT %llu\n", (unsigned long long)((x + y) % 1000003ULL));
  return 0;
}
