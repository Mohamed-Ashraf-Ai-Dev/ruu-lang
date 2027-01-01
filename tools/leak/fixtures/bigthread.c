// A THREADED PROGRAM UNDER THE ALLOCATION COUNTER, and the fixture the counter's calloc fix has
// never had. The counter used to write calloc as malloc plus memset, and at -O2 the compiler folded
// that pair back into a call to calloc - the function being written - so the shim called itself
// until the run was killed: no output, no counter line, exit 124 under a timeout. Single-threaded
// fixtures never showed it because nothing in them made the fold survive the optimizer.
//
// The thread count is an argument so the test can ask whether the live count comes BACK: every
// block a worker takes is freed before it returns, so a run with four workers and a run with
// sixteen must end holding the same number of blocks. A program that merely exits 0 proves less.
#include <pthread.h>
#include <stdlib.h>
#include <string.h>

#define PER_THREAD 256

static void *worker(void *arg) {
  long id = (long)arg;
  void *held[PER_THREAD];
  for (int i = 0; i < PER_THREAD; i++) {
    size_t n = 16 + (size_t)((i * 7 + id) % 64);
    // BOTH ENTRY POINTS: the fold is in calloc, and a counter that only sees malloc would not
    // notice the day it came back.
    held[i] = (i & 1) ? calloc(1, n) : malloc(n);
    memset(held[i], (int)(id + i), n);
  }
  for (int i = 0; i < PER_THREAD; i++) free(held[i]);
  return NULL;
}

int main(int argc, char **argv) {
  long threads = argc > 1 ? strtol(argv[1], NULL, 10) : 8;
  if (threads < 1 || threads > 64) return 2;
  pthread_t t[64];
  for (long i = 0; i < threads; i++) pthread_create(&t[i], NULL, worker, (void *)i);
  for (long i = 0; i < threads; i++) pthread_join(t[i], NULL);
  return 0;
}
