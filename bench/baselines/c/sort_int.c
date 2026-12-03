/* Baseline: Park-Miller LCG fill + qsort + checksum in C (gcc -O2). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

static int cmp_i64(const void *a, const void *b) {
  int64_t x = *(const int64_t *)a, y = *(const int64_t *)b;
  return (x > y) - (x < y);
}

int main(int argc, char **argv) {
  size_t n = 300000;
  for (int i = 1; i < argc; i++) if (strcmp(argv[i], "quick") == 0) n = 30000;
  int64_t *v = malloc(n * sizeof *v);
  uint64_t x = 123456789ULL;
  for (size_t i = 0; i < n; i++) {
    x = (x * 48271ULL) % 2147483647ULL;
    v[i] = (int64_t)x;
  }
  qsort(v, n, sizeof *v, cmp_i64);
  int64_t sum = 0;
  for (size_t j = 0; j < n; j++) sum = (sum + v[j] % 1000003) % 1000003;
  printf("RESULT %lld\n", (long long)sum);
  free(v);
  return 0;
}
