/* Baseline: string building by repeated append into a growing buffer in C (gcc -O2). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char **argv) {
  size_t n = 200000;
  for (int i = 1; i < argc; i++) if (strcmp(argv[i], "quick") == 0) n = 20000;
  size_t cap = 64, len = 0;
  char *s = malloc(cap);
  for (size_t i = 0; i < n; i++) {
    char piece[32];
    int plen = snprintf(piece, sizeof piece, "item%zu;", i % 1000);
    if (len + (size_t)plen + 1 > cap) { while (len + (size_t)plen + 1 > cap) cap *= 2; s = realloc(s, cap); }
    memcpy(s + len, piece, (size_t)plen);
    len += (size_t)plen;
  }
  printf("RESULT %zu\n", len);
  free(s);
  return 0;
}
