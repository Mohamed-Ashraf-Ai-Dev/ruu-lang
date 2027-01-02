// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE POISON RUN'S OWN FIXTURE. It reads one byte of a block it has freed: without the poison it prints
// a garbage character and exits 0, which is the whole defect - a wrong read that looks like a run. With
// the poison it dies on the read.
//
// WHAT IT PROVES: that tools/leak/poison_free.c makes a read of a freed block a SIGSEGV, on this
// machine, in this build. WHAT IT DOES NOT PROVE: that a Ruu program can produce such a read. It cannot
// - the language's borrow checker refuses the shape (see tools/leak-poison.mjs), and the one shape that
// did compile is a stack use-after-scope, which no heap instrument can see. So this is a fixture of the
// INSTRUMENT, and the lane fails if it stops firing.
#include <stdio.h>
#include <stdlib.h>
int main(void) {
  char *p = malloc(32);
  p[0] = 'x';
  free(p);
  printf("read %c\n", p[0]);
  return 0;
}
