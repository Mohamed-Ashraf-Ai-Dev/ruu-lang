/* Baseline: recursive Fibonacci in C (gcc -O2). */
#include <stdio.h>
#include <stdint.h>
#include <string.h>

static int32_t fib(int32_t n) {
  if (n < 2) return n;
  return fib(n - 1) + fib(n - 2);
}

int main(int argc, char **argv) {
  int32_t n = 32;
  for (int i = 1; i < argc; i++) if (strcmp(argv[i], "quick") == 0) n = 22;
  printf("RESULT %d\n", fib(n));
  return 0;
}
