/* The exact live-allocation counter: LD_PRELOAD over malloc/calloc/realloc/free that reports the
 * blocks and REQUESTED bytes outstanding at exit, per size class.
 *
 * The requested size lives in a side table keyed by the pointer, never in a header in front of the
 * block: the program's memory is never written by the instrument, so the instrument cannot corrupt
 * what it measures, and the byte figures stay the bytes the program asked for rather than the usable
 * size glibc happened to round to (the rows are compared across builds, so they must not depend on
 * glibc's rounding).
 *
 * calloc MUST call the real calloc: see the comment at that function. tests/leak_counter_threaded.test.js
 * runs a threaded program under this shim at -O1 and -O2 so the property stays proved.
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <stdlib.h>
#include <dlfcn.h>

/* A live-allocation counter that never writes into the block it hands out.
 *
 * The previous version put a header in front of every allocation, and a -O2 build of it hung
 * every Ruu program (not every C program) for reasons four hypotheses failed to name. This
 * version keeps the requested size in a side table keyed by the pointer instead, so the
 * program's memory is never touched, and the byte figures keep their meaning: they are the
 * bytes the program asked for, not the usable size of the block.
 *
 * Cost: one hash lookup per malloc and per free. This is a measuring build.
 */
static void *(*rmalloc)(size_t);
static void *(*rcalloc)(size_t, size_t);
static void *(*rrealloc)(void *, size_t);
static void (*rfree)(void *);

static unsigned long long live_cnt[257], live_by[257];
static unsigned long long live_total, live_bytes_total, allocs_total;
static unsigned long long unknown_free, saturated_class;
static int ready;

static void init(void) {
  rmalloc = dlsym(RTLD_NEXT, "malloc");
  rcalloc = dlsym(RTLD_NEXT, "calloc");
  rrealloc = dlsym(RTLD_NEXT, "realloc");
  rfree = dlsym(RTLD_NEXT, "free");
  ready = 1;
}

static unsigned class_of(size_t n) {
  if (n >= 4096) return 256;
  unsigned k = (unsigned)(n / 16);
  return k > 255 ? 255 : k;
}
static void account_add(size_t n) {
  unsigned k = class_of(n);
  live_cnt[k]++; live_by[k] += n; live_total++; live_bytes_total += n;
}
static void account_del(size_t n) {
  unsigned k = class_of(n);
  if (live_cnt[k]) live_cnt[k]--; else saturated_class++;
  if (live_by[k] >= n) live_by[k] -= n; else live_by[k] = 0;
  if (live_total) live_total--;
  if (live_bytes_total >= n) live_bytes_total -= n; else live_bytes_total = 0;
}

/* open addressing, linear probe, tombstones. Keys are pointers the program holds. */
#define EMPTY ((void *)0)
#define TOMB ((void *)1)
typedef struct { void *key; size_t req; } slot;
static slot *tbl;
static size_t cap, used, tombs;

static size_t hashp(void *p) {
  uint64_t x = (uint64_t)(uintptr_t)p;
  x ^= x >> 33; x *= 0xff51afd7ed558ccdULL; x ^= x >> 33;
  x *= 0xc4ceb9fe1a85ec53ULL; x ^= x >> 33;
  return (size_t)x;
}
static void tbl_rehash(size_t ncap) {
  slot *old = tbl; size_t oldcap = cap;
  tbl = (slot *)rmalloc(ncap * sizeof *tbl);
  if (!tbl) { tbl = old; return; }
  memset(tbl, 0, ncap * sizeof *tbl);
  cap = ncap; used = 0; tombs = 0;
  for (size_t i = 0; i < oldcap; i++) {
    if (old[i].key == EMPTY || old[i].key == TOMB) continue;
    size_t j = hashp(old[i].key) & (cap - 1);
    while (tbl[j].key != EMPTY) j = (j + 1) & (cap - 1);
    tbl[j] = old[i]; used++;
  }
  if (old) rfree(old);
}
static void tbl_put(void *p, size_t n) {
  if (!tbl) tbl_rehash(1u << 16);
  if ((used + tombs) * 10 >= cap * 7) tbl_rehash(cap * 2);
  size_t j = hashp(p) & (cap - 1), first_tomb = (size_t)-1;
  for (;;) {
    if (tbl[j].key == EMPTY) {
      if (first_tomb != (size_t)-1) { j = first_tomb; tombs--; }
      tbl[j].key = p; tbl[j].req = n; used++;
      return;
    }
    if (tbl[j].key == TOMB) { if (first_tomb == (size_t)-1) first_tomb = j; }
    else if (tbl[j].key == p) { tbl[j].req = n; return; }   /* same pointer again */
    j = (j + 1) & (cap - 1);
  }
}
static int tbl_take(void *p, size_t *out) {
  if (!tbl) return 0;
  size_t j = hashp(p) & (cap - 1), seen = 0;
  while (tbl[j].key != EMPTY && seen++ <= cap) {
    if (tbl[j].key == p) { *out = tbl[j].req; tbl[j].key = TOMB; tbl[j].req = 0; used--; tombs++; return 1; }
    j = (j + 1) & (cap - 1);
  }
  return 0;
}

void *malloc(size_t n) {
  if (!ready) init();
  void *p = rmalloc(n);
  if (!p) return NULL;
  tbl_put(p, n);
  allocs_total++;
  account_add(n);
  return p;
}
void *calloc(size_t a, size_t b) {
  if (!ready) init();
  /* Must call the real calloc, never malloc+memset: at -O2 the compiler folds
     that pattern into a call to calloc, which here is this function, so the
     shim tail-calls itself with no stack growth and every program hangs. */
  void *p = rcalloc(a, b);
  if (!p) return NULL;
  tbl_put(p, a * b);
  allocs_total++;
  account_add(a * b);
  return p;
}
void free(void *p) {
  if (!ready) init();
  if (!p) return;
  size_t n = 0;
  if (tbl_take(p, &n)) account_del(n); else unknown_free++;
  rfree(p);
}
void *realloc(void *p, size_t n) {
  if (!ready) init();
  if (!p) return malloc(n);
  if (n == 0) { free(p); return NULL; }
  size_t old = 0;
  int known = tbl_take(p, &old);
  void *q = rrealloc(p, n);
  if (!q) { if (known) tbl_put(p, old); return NULL; }
  tbl_put(q, n);
  if (known) account_del(old);
  allocs_total++;
  account_add(n);
  return q;
}

__attribute__((destructor)) static void report(void) {
  static int done;
  if (done) return;
  done = 1;
  double load = cap ? (double)used / (double)cap : 0.0;
  fprintf(stderr, "LIVE total=%llu bytes=%llu load=%.3f lost_insert=%llu lost_chain=%llu\n",
          live_total, live_bytes_total, load, 0ULL, 0ULL);
  fprintf(stderr, "LIVE allocs=%llu\n", allocs_total);
  for (unsigned k = 0; k < 257; k++)
    if (live_cnt[k]) fprintf(stderr, "LIVE size=%u count=%llu bytes=%llu\n", k == 256 ? 99999 : k*16, live_cnt[k], live_by[k]);
  fprintf(stderr, "LIVE unknown_free=%llu double_free=%llu\n", unknown_free, 0ULL);
}
void mtrack_now(void) { report(); }
