/* Baseline: a tight loop of float64 arithmetic in C (gcc -O2).
   Same work as bench/kernels/arith_float.ruu. No -ffast-math: the comparison
   must be against the same IEEE operations the Ruu side emits. */
#include <stdio.h>
#include <stdint.h>
#include <string.h>

int main(int argc, char **argv) {
  uint64_t n = 200000000ULL;
  for (int i = 1; i < argc; i++) if (strcmp(argv[i], "quick") == 0) n = 20000000ULL;
  double x = 1.0, acc = 0.0;
  for (uint64_t i = 0; i < n; i++) {
    x = x * 1.0000001 + 0.5;
    if (x > 1000000.0) x = x - 1000000.0;
    acc = acc + x;
  }
  printf("RESULT %lld\n", (long long)acc);
  return 0;
}
