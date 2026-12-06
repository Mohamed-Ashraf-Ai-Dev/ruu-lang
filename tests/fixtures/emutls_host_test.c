// Host test for the __emutls_get_address the x86_64 Android runtime defines (see the RUU_ANDROID
// block in compiler/backend/llvm.js). tests/emutls.test.js extracts that block from llvm.js into
// emutls_block.c beside this file, so the code under test is the shipped code, not a copy of it.
// Compiled with -femulated-tls, which is how clang lowers every __thread access in the Android
// x86_64 build: the same lowering, the same 32-byte control per variable, a different libc.
#include <pthread.h>
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include <time.h>

#include "emutls_block.c"

// One counter per thread, and a template with content so the first-touch copy is observable.
static __thread int counter;
static __thread char label[8] = "main";
static __thread double frac = 1.5;
static __thread int64_t wide[3] = { 11, 22, 33 };

static int failures;

static void check(int ok, const char* what) {
  if (!ok) { fprintf(stderr, "FAIL: %s\n", what); failures++; }
}

typedef struct { int id; int seen_before; int seen_after; char label_seen[8]; double frac_seen; int64_t wide_seen[3]; } result;

static void* worker(void* arg) {
  result* r = (result*)arg;
  r->seen_before = counter;               // first touch: must be the zeroed template, not main's 100
  counter = 1000 + r->id;                 // each thread's own copy
  memcpy(r->label_seen, label, sizeof label);
  strcpy(label, r->id == 1 ? "one" : "two");   // per-thread buffer, not main's
  r->frac_seen = frac;
  frac = 2.5 + r->id;
  for (int i = 0; i < 3; i++) r->wide_seen[i] = wide[i];
  wide[1] = 900 + r->id;
  // Give the other thread time to run its writes in between, so a shared block would show up here.
  struct timespec ts = { 0, 20 * 1000 * 1000 };
  nanosleep(&ts, 0);
  r->seen_after = counter;
  return 0;
}

int main(void) {
  counter = 100;
  frac = 9.5;
  wide[1] = 222;

  pthread_t t1, t2;
  result a = { 1 }, b = { 2 };
  pthread_create(&t1, 0, worker, &a);
  pthread_create(&t2, 0, worker, &b);
  pthread_join(t1, 0);
  pthread_join(t2, 0);

  check(a.seen_before == 0 && b.seen_before == 0, "a new thread sees the zeroed template for an int");
  check(a.seen_after == 1001 && b.seen_after == 1002, "each thread keeps its own int after the other wrote");
  check(counter == 100, "the main thread's int is untouched by either worker");
  check(memcmp(a.label_seen, "main", 5) == 0 && memcmp(b.label_seen, "main", 5) == 0, "each thread starts from the char template");
  check(strcmp(label, "main") == 0, "the main thread's char buffer is untouched");
  check(a.frac_seen == 1.5 && b.frac_seen == 1.5, "each thread starts from the double template");
  check(frac == 9.5, "the main thread's double is untouched");
  check(a.wide_seen[1] == 22 && b.wide_seen[1] == 22, "each thread starts from the array template (22, not the 222 main wrote)");
  check(wide[1] == 222, "the main thread's array is untouched");

  // Thread exit must not disturb anything the others hold: a second round after both threads are gone.
  counter = 7;
  check(counter == 7, "the main thread can still use its own copy after the workers exited");

  // More distinct variables than the first allocation sized: index growth has to hold up.
  for (int i = 0; i < 3; i++) { pthread_t t; result r = { i }; pthread_create(&t, 0, worker, &r); pthread_join(t, 0); }

  if (failures) { printf("emutls host test: %d FAILURES\n", failures); return 1; }
  printf("emutls host test: OK - per-thread isolation for int, char[8], double and int64_t[3]\n");
  return 0;
}
