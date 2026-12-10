/* dfree.c - fires when a block is freed twice.
 *
 *     cc -shared -fPIC -O2 -o dfree.so dfree.c -ldl
 *     LD_PRELOAD=$PWD/dfree.so ./program
 *
 * A leak count on its own is half an argument: the other half is that the change did not free the
 * same block twice. This shim answers only that question, and it answers it by tracking the live
 * set rather than the history of frees - a free address can be handed out again by the next malloc,
 * and a history of freed pointers would call that reuse a double free. malloc, calloc and realloc
 * insert, free removes, and a free of a pointer that is not currently live is a fire.
 *
 * Printed on stderr at exit:
 *
 *     DFREE fires=<n>
 *
 * and one `DOUBLE FREE <ptr>` line per fire, at most eight of them. Both controls are in
 * tests/dfree_detector.test.js: a program that frees twice must fire, a thousand malloc/free pairs
 * must report zero. What it cannot see: a block freed after its pointer was reused by something the
 * shim did not see allocated (memory from mmap, a static buffer, another allocator), and a use after
 * free that never reaches free again - that is not this instrument's question.
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <dlfcn.h>
#include <stdint.h>

static void *(*rf)(void *);
static void *(*rm)(size_t);
static void *(*rc)(size_t, size_t);
static void *(*rr)(void *, size_t);

#define DFREE_SLOTS (1u << 21)
static uintptr_t tab[DFREE_SLOTS];
static size_t sz[DFREE_SLOTS];
static unsigned long fires;
/* THE LIVE TOTAL, so this instrument can be compared with mtrack_live's. It is a different structure
 * answering the same question - an open-addressed live SET rather than a header on every block - which
 * is the point: two instruments that agree on a real program are evidence, where one instrument and its
 * own fixture only prove it can count something nobody frees. */
static unsigned long long live_blocks, live_bytes;

static inline uintptr_t hsh(uintptr_t p) { return (p >> 4) % DFREE_SLOTS; }

/* Open addressing. A deleted slot keeps a tombstone (1) so a probe chain never ends early; a real
 * pointer is never 0 or 1. */
static void ins(uintptr_t p, size_t n) {
  uintptr_t h = hsh(p);
  for (int i = 0; i < 64; i++) {
    unsigned k = (unsigned)((h + i) % DFREE_SLOTS);
    if (tab[k] == 0 || tab[k] == 1) { tab[k] = p; sz[k] = n; live_blocks++; live_bytes += n; return; }
  }
}

static int del(uintptr_t p) {
  uintptr_t h = hsh(p);
  for (int i = 0; i < 64; i++) {
    unsigned k = (unsigned)((h + i) % DFREE_SLOTS);
    uintptr_t *s = &tab[k];
    if (*s == 0) return 0;
    if (*s == p) { live_blocks--; live_bytes -= sz[k]; *s = 1; return 1; }
  }
  return 0;
}

void *malloc(size_t n) { if (!rm) rm = dlsym(RTLD_NEXT, "malloc"); void *p = rm(n); if (p) ins((uintptr_t)p, n); return p; }
void *calloc(size_t a, size_t b) { if (!rc) rc = dlsym(RTLD_NEXT, "calloc"); void *p = rc(a, b); if (p) ins((uintptr_t)p, a * b); return p; }
void *realloc(void *q, size_t n) { if (!rr) rr = dlsym(RTLD_NEXT, "realloc"); if (q) del((uintptr_t)q); void *p = rr(q, n); if (p) ins((uintptr_t)p, n); return p; }

void free(void *p) {
  if (!rf) rf = dlsym(RTLD_NEXT, "free");
  if (p && !del((uintptr_t)p)) {
    fires++;
    if (fires < 8) fprintf(stderr, "DOUBLE FREE %p\n", p);
  }
  rf(p);
}

__attribute__((destructor)) static void report(void) { fprintf(stderr, "DFREE fires=%lu live=%llu bytes=%llu\n", fires, live_blocks, live_bytes); }
