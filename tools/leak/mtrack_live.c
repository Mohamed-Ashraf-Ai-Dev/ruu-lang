#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <dlfcn.h>

#define CAP (1u<<21)
static struct { void *p; unsigned int sz; } tab[CAP];
static void *(*rmalloc)(size_t);
static void *(*rcalloc)(size_t, size_t);
static void *(*rrealloc)(void *, size_t);
static void (*rfree)(void *);
static int ready;
static unsigned long long lost; /* allocations the table had no room to record */

static void init(void) {
  rmalloc = dlsym(RTLD_NEXT, "malloc");
  rcalloc = dlsym(RTLD_NEXT, "calloc");
  rrealloc = dlsym(RTLD_NEXT, "realloc");
  rfree = dlsym(RTLD_NEXT, "free");
  ready = 1;
}
static void put(void *p, unsigned int sz) {
  if (!p) return;
  unsigned h = ((unsigned long)p >> 4) & (CAP - 1);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h + i) & (CAP - 1);
    if (tab[j].p == p) { tab[j].sz = sz; return; }
    if (!tab[j].p) { tab[j].p = p; tab[j].sz = sz; return; }
  }
  /* The table is full. Recording nothing here is the one failure mode that makes this counter lie in
     the safe-looking direction: the block is never counted, and its later free finds no slot, so the
     pair reads flat and a leak looks freed. Say so instead. */
  lost++;
}
static unsigned int del(void *p) {
  if (!p) return 0;
  unsigned h = ((unsigned long)p >> 4) & (CAP - 1);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h + i) & (CAP - 1);
    if (tab[j].p == p) { unsigned int s = tab[j].sz; tab[j].p = 0; tab[j].sz = 0; return s; }
    if (!tab[j].p) return 0;
  }
  return 0;
}
void *malloc(size_t n) { if (!ready) init(); void *p = rmalloc(n); put(p, (unsigned)n); return p; }
void *calloc(size_t a, size_t b) { if (!ready) init(); void *p = rcalloc(a, b); put(p, (unsigned)(a*b)); return p; }
void *realloc(void *q, size_t n) { if (!ready) init(); del(q); void *p = rrealloc(q, n); put(p, (unsigned)n); return p; }
void free(void *p) { if (!ready) init(); del(p); rfree(p); }

__attribute__((destructor)) static void report(void) {
  static unsigned long long cnt[258], byt[258];
  unsigned long long tot = 0, totb = 0;
  for (unsigned i = 0; i < CAP; i++) {
    if (!tab[i].p) continue;
    unsigned s = tab[i].sz;
    unsigned k = s < 4096 ? s / 16 : 256;
    cnt[k]++; byt[k] += s; tot++; totb += s;
  }
  fprintf(stderr, "LIVE total=%llu bytes=%llu\n", tot, totb);
  if (lost) fprintf(stderr, "LIVE SATURATED lost=%llu cap=%u\n", lost, CAP);
  for (unsigned k = 0; k < 257; k++)
    if (cnt[k]) fprintf(stderr, "LIVE size=%u count=%llu bytes=%llu\n", k == 256 ? 99999 : k*16, cnt[k], byt[k]);
}

/* Query on demand. A program that leaves through _exit() never reaches the destructor above, so a
   retention control has to be able to ask for the count while it is still alive. */
void mtrack_now(void) { report(); }
