/* A WARNING ABOUT A DIFFERENT COUNTER, kept here because this is the file a merge would bring.
   A header-based rewrite of this counter exists on the local branch scratch/series-10 at
   8c632de2 (72e67427, 1da70a31, c837d60e), and it HANGS on every program it is preloaded into:
   killed at 60 s on a closure fixture at n=2000, 25 s at n=200, and 12 s on a trivial string loop
   with no closures - CPU-bound, no output, no progress. This table counter does the same three
   fixtures in 13-14 ms. Nothing later on that branch fixes it.
   SO: anything wanted from scratch/series-10 must be taken WITHOUT tools/leak/mtrack_live.c. That
   branch's own copy of this file carries the same warning at its top, added at 0bf19db6, but its
   prerequisite is not on origin, so the note is repeated here where a merge would see it. */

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
// WHAT THE INSTRUMENT KNOWS IT LOST. A fixed table with a probe budget can drop an insertion or
// truncate a chain, and when it does the reading is a plausible number rather than an obviously
// broken one - which is how a row came to be asserted above this counter's ceiling and read 0.10
// blocks per iteration for a shape that produces 2.00. Counting the losses makes that a fact the
// tool can refuse on instead of a convention about how many blocks are allowed to be live.
static unsigned long long lost_insert, lost_chain;
// HOW MANY TIMES THE PROGRAM ASKED FOR MEMORY, as opposed to how much it still holds. A shape that
// builds its value at run time allocates once per iteration; a fixture that builds a static literal
// allocates nothing at all, and until this counter existed the two were indistinguishable in the
// table - both read a flat pair, and a flat pair was the whole verdict for a freed row.
static unsigned long long allocs;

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
  lost_insert++;
}
static unsigned int del(void *p) {
  if (!p) return 0;
  unsigned h = ((unsigned long)p >> 4) & (CAP - 1);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h + i) & (CAP - 1);
    if (tab[j].p == p) { unsigned int s = tab[j].sz; tab[j].p = 0; tab[j].sz = 0; return s; }
    if (!tab[j].p) return 0;
  }
  lost_chain++;
  return 0;
}
void *malloc(size_t n) { if (!ready) init(); void *p = rmalloc(n); allocs++; put(p, (unsigned)n); return p; }
void *calloc(size_t a, size_t b) { if (!ready) init(); void *p = rcalloc(a, b); allocs++; put(p, (unsigned)(a*b)); return p; }
void *realloc(void *q, size_t n) { if (!ready) init(); del(q); void *p = rrealloc(q, n); if (p) allocs++; put(p, (unsigned)n); return p; }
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
  // THE ANSWER IS THE LAST LINE, AND IT IS PRINTED LAST ON PURPOSE. This counter used to print the
  // total first and one line per size class after it, and on 24 Dec a reader took the last line of
  // the output for the total and reported a leaking shape as flat: "LIVE size=99999 count=1
  // bytes=4096" is one size class, not the program. The per-class lines are diagnostics and now come
  // first; the total comes last, so tail -1 is the answer and `grep 'LIVE total='` is the same line.
  // A reader who does not know which line is the answer will take whichever one is at the bottom, so
  // the bottom one had better be it.
  for (unsigned k = 0; k < 257; k++)
    if (cnt[k]) fprintf(stderr, "LIVE size=%u count=%llu bytes=%llu\n", k == 256 ? 99999 : k*16, cnt[k], byt[k]);
  // THE NUMBER AND ITS HEALTH, on one line. Load factor is slots used over slots available, so a
  // reading at 0.95 is one whose insertions were competing for the last few slots even when nothing
  // was lost yet. lost_insert and lost_chain are exact: they count the probe budgets that ran out.
  fprintf(stderr, "LIVE total=%llu bytes=%llu load=%.3f lost_insert=%llu lost_chain=%llu allocs=%llu\n",
          tot, totb, (double)tot / (double)CAP, lost_insert, lost_chain, allocs);
  if (lost_insert || lost_chain) {
    fprintf(stderr, "LIVE SATURATED: this counter dropped %llu insertion(s) and truncated %llu probe chain(s); every number on this line is void\n",
            lost_insert, lost_chain);
  }
}
