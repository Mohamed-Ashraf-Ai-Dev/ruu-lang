// A leak counter that also catches a free it has already seen: the detector the leak fixtures need.
//
// The plain counter (mtrack_live.c) reports what is still allocated at exit. That is enough to
// measure a leak and useless for the question a free rule actually risks: is this block being freed
// twice? A double free frequently does not abort - it corrupts, or it silently succeeds because the
// block was recycled - so a fixture that waits for a crash proves nothing. This shim records every
// block it hands out, records every block it is asked to free, and reports a second free of a block
// it has already seen released, plus any free of a pointer it never allocated (an interior pointer,
// a static buffer, or a stack address).
//
// It prints both numbers so a row can assert BOTH directions at once: memory that did not grow, and
// no block freed twice. A single-sided counter cannot tell a fix from a double free that balances.
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <dlfcn.h>

#define CAP (1u<<21)
static struct { void *p; unsigned int sz; } tab[CAP];   // live allocations
static void *rel[CAP];                                   // blocks already freed
static void *(*rmalloc)(size_t);
static void *(*rcalloc)(size_t, size_t);
static void *(*rrealloc)(void *, size_t);
static void (*rfree)(void *);
static int ready;
static unsigned long long free_total, free_unknown, free_double, free_live_miss;

static void init(void) {
  rmalloc = dlsym(RTLD_NEXT, "malloc");
  rcalloc = dlsym(RTLD_NEXT, "calloc");
  rrealloc = dlsym(RTLD_NEXT, "realloc");
  rfree = dlsym(RTLD_NEXT, "free");
  ready = 1;
}

static unsigned h_of(void *p) { return ((unsigned long)p >> 4) & (CAP - 1); }

static void put(void *p, unsigned int sz) {
  if (!p) return;
  unsigned h = h_of(p);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h + i) & (CAP - 1);
    if (tab[j].p == p) { tab[j].sz = sz; return; }
    if (!tab[j].p) { tab[j].p = p; tab[j].sz = sz; return; }
  }
}

// Remove a live block. Returns 0 when the block was not live, which is the interesting case.
static unsigned int del(void *p) {
  if (!p) return 0;
  unsigned h = h_of(p);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h + i) & (CAP - 1);
    if (tab[j].p == p) { unsigned int s = tab[j].sz; tab[j].p = 0; tab[j].sz = 0; return s; }
    if (!tab[j].p) return 0;
  }
  return 0;
}

static void rel_put(void *p) {
  if (!p) return;
  unsigned h = h_of(p);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h + i) & (CAP - 1);
    if (rel[j] == p) return;
    if (!rel[j]) { rel[j] = p; return; }
  }
}

// Was this pointer freed before, with no allocation of the same address since?
static int rel_has(void *p) {
  if (!p) return 0;
  unsigned h = h_of(p);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h + i) & (CAP - 1);
    if (rel[j] == p) return 1;
    if (!rel[j]) return 0;
  }
  return 0;
}

static void rel_del(void *p) {
  if (!p) return;
  unsigned h = h_of(p);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h + i) & (CAP - 1);
    if (rel[j] == p) { rel[j] = 0; return; }
    if (!rel[j]) return;
  }
}

void *malloc(size_t n) { if (!ready) init(); void *p = rmalloc(n); rel_del(p); put(p, (unsigned)n); return p; }
void *calloc(size_t a, size_t b) { if (!ready) init(); void *p = rcalloc(a, b); rel_del(p); put(p, (unsigned)(a*b)); return p; }
void *realloc(void *q, size_t n) {
  if (!ready) init();
  if (q) { if (!del(q)) { free_unknown++; } else { rel_put(q); } }
  void *p = rrealloc(q, n);
  rel_del(p); put(p, (unsigned)n);
  return p;
}
void free(void *p) {
  if (!ready) init();
  if (!p) { rfree(p); return; }
  free_total++;
  // Report at the moment of detection, not at exit: the C library aborts the process on its own
  // double-free check before any destructor runs, so an exit-time report would never print on the
  // exact program this shim exists to catch.
  if (rel_has(p)) {
    free_double++;
    fprintf(stderr, "FREE DOUBLE p=%p total=%llu double=%llu\n", p, free_total, free_double);
    fflush(stderr);
  }
  if (!del(p)) {
    free_unknown++;
    fprintf(stderr, "FREE UNKNOWN p=%p total=%llu unknown=%llu\n", p, free_total, free_unknown);
    fflush(stderr);
  } else rel_put(p);
  rfree(p);
}

__attribute__((destructor)) static void report(void) {
  unsigned long long cnt[258], byt[258];
  unsigned long long tot = 0, totb = 0;
  memset(cnt, 0, sizeof cnt); memset(byt, 0, sizeof byt);
  for (unsigned i = 0; i < CAP; i++) {
    if (!tab[i].p) continue;
    unsigned s = tab[i].sz;
    unsigned k = s < 4096 ? s / 16 : 256;
    cnt[k]++; byt[k] += s; tot++; totb += s;
  }
  fprintf(stderr, "LIVE total=%llu bytes=%llu\n", tot, totb);
  fprintf(stderr, "FREE total=%llu double=%llu unknown=%llu live_miss=%llu\n", free_total, free_double, free_unknown, free_live_miss);
  for (unsigned k = 0; k < 257; k++)
    if (cnt[k]) fprintf(stderr, "LIVE size=%u count=%llu bytes=%llu\n", k == 256 ? 99999 : k * 16, cnt[k], byt[k]);
}
