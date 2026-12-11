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
// Every allocation this process makes, not only the ones still live at exit. The survivors line below
// is what outlived teardown; this is the volume that went through malloc in the first place, and the
// two are different questions. They were conflated once, in a message, and a fit was built on the
// wrong pair of numbers as a result.
static unsigned long long all_n, all_b;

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
void *malloc(size_t n) { if (!ready) init(); void *p = rmalloc(n); all_n++; all_b += n; put(p, (unsigned)n); return p; }
void *calloc(size_t a, size_t b) { if (!ready) init(); void *p = rcalloc(a, b); all_n++; all_b += a*b; put(p, (unsigned)(a*b)); return p; }
void *realloc(void *q, size_t n) { if (!ready) init(); del(q); void *p = rrealloc(q, n); all_n++; all_b += n; put(p, (unsigned)n); return p; }
void free(void *p) { if (!ready) init(); del(p); rfree(p); }

// WHAT THIS COUNTER ANSWERS, AND WHAT IT CANNOT SEE. The report below runs as a destructor: it is
// read once, at process exit, after the program's own frees have run. So the number it prints is what
// outlived teardown - blocks the program leaked past its own cleanup - and nothing else. It cannot see
// memory that is retained during a run and released before the process exits, because by the time it
// looks, that memory is gone. Two readings at two frame counts differ by what leaks per frame; they do
// not say what is resident at the last frame, and a gate built on this counter can read zero while
// resident memory climbs. That is a property of this instrument, not of any number it has produced,
// and it is written here rather than in a document because the next person to read a green will be
// looking at this file.
//
// A positive control for it has to be a real leak: a block the ownership model cannot free before
// exit. Retaining into a local that main's own teardown frees shows no change here, correctly, and
// proves nothing about whether the counter can see retention at all.
__attribute__((destructor)) static void report(void) {
  static unsigned long long cnt[258], byt[258];
  unsigned long long tot = 0, totb = 0;
  for (unsigned i = 0; i < CAP; i++) {
    if (!tab[i].p) continue;
    unsigned s = tab[i].sz;
    unsigned k = s < 4096 ? s / 16 : 256;
    cnt[k]++; byt[k] += s; tot++; totb += s;
  }
  fprintf(stderr, "ALLOC total=%llu bytes=%llu\n", all_n, all_b);
  fprintf(stderr, "LIVE total=%llu bytes=%llu\n", tot, totb);
  for (unsigned k = 0; k < 257; k++)
    if (cnt[k]) fprintf(stderr, "LIVE size=%u count=%llu bytes=%llu\n", k == 256 ? 99999 : k*16, cnt[k], byt[k]);
}
