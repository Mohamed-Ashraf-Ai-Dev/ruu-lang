/* Order log: every malloc/calloc/realloc/free in a size window is written, in order, with the
   running live block and byte counts.

       cc -shared -fPIC -O2 -o livelog.so livelog.c -ldl
       LD_PRELOAD=$PWD/livelog.so ./program 2>events.log

   One line per event on stderr:

       M <bytes> <live blocks> <live bytes>     malloc
       C <bytes> <live blocks> <live bytes>     calloc
       R <bytes> <live blocks> <live bytes>     realloc
       F <bytes> <live blocks> <live bytes>     free

   mtrack_live.c answers "how many blocks are alive at exit". That cannot tell a block freed at a
   drop point from one that was never allocated, or from one freed by the runtime's own teardown:
   all three end at the same total. This shim answers "in what order", so a free can be placed
   before or after the allocations that follow it, and a drop point can be read as a fact about
   the run instead of an inference from a total. Read the log in order; the totals are the summary.

   What it cannot see, and what it therefore cannot answer:
   - memory from mmap or from the OS any other way, stack, or static storage. A block the runtime
     gets that way is invisible and its free is invisible;
   - blocks allocated before the shim loaded, and blocks whose usable size falls outside
     [MTRK_LO, MTRK_HI] (defaults 1 and 1048576): not logged and not counted, so a window can
     hide a leak. Say which window a figure came from;
   - requested sizes. Sizes here are malloc_usable_size, which is larger than the request, so the
     same block reads 24 here and 16 in mtrack_live.c. Do not compare the two byte figures;
   - whether a block is a leak at all, or which function allocated it (mtrack_site.c);
   - a double free or a use after free (dfree.c). This shim counts a second free as another free
     and lets the byte total go where the arithmetic takes it;
   - program statement order, strictly: it logs interceptor order. That is program order for a
     single-threaded program, and is not for a threaded one;
   - anything after the flush. Lines are buffered and written at exit, so a program that calls
     _exit or dies on a signal loses the tail of its log.
*/
#define _GNU_SOURCE
#include <stdlib.h>
#include <string.h>
#include <dlfcn.h>
#include <unistd.h>
#include <stdio.h>
#include <malloc.h>

static void *(*rmalloc)(size_t); static void *(*rcalloc)(size_t,size_t);
static void *(*rrealloc)(void*,size_t); static void (*rfree)(void*);
static size_t lo = 1, hi = 1048576;
static unsigned long long liveb, liveB;
static int ready, off;
static char buf[1<<16]; static size_t bl;

static void flushb(void) { if (bl) { ssize_t w = write(2, buf, bl); (void)w; bl = 0; } }
static void emit(char c, size_t sz) {
  if (off) return;
  char t[64]; int n = snprintf(t, sizeof t, "%c %zu %llu %llu\n", c, sz, liveb, liveB);
  if (bl + (size_t)n > sizeof buf) flushb();
  memcpy(buf + bl, t, (size_t)n); bl += (size_t)n;
}
static void fin(void) __attribute__((destructor));
static void fin(void) { flushb(); }
static void init(void) {
  rmalloc = dlsym(RTLD_NEXT,"malloc"); rcalloc = dlsym(RTLD_NEXT,"calloc");
  rrealloc = dlsym(RTLD_NEXT,"realloc"); rfree = dlsym(RTLD_NEXT,"free");
  const char *a = getenv("MTRK_LO"), *b = getenv("MTRK_HI");
  if (a) lo = strtoul(a, NULL, 10);
  if (b) hi = strtoul(b, NULL, 10);
  ready = 1;
}
static int tracked(size_t sz) { return sz >= lo && sz <= hi; }
void *malloc(size_t sz) { if (!ready) init(); void *p = rmalloc(sz); size_t u = p ? malloc_usable_size(p) : 0; if (tracked(u) && p) { liveb++; liveB += u; emit('M', u); } return p; }
void *calloc(size_t n, size_t sz) { if (!ready) init(); void *p = rcalloc(n, sz); size_t u = p ? malloc_usable_size(p) : 0; if (tracked(u) && p) { liveb++; liveB += u; emit('C', u); } return p; }
void *realloc(void *q, size_t sz) { if (!ready) init(); void *p = rrealloc(q, sz); size_t u = p ? malloc_usable_size(p) : 0; if (tracked(u) && p) { liveb++; liveB += u; emit('R', u); } return p; }
void free(void *p) { if (!ready) init(); if (p) { size_t sz = malloc_usable_size(p); if (tracked(sz)) { if (liveb) liveb--; liveB = (liveB >= sz ? liveB - sz : 0); emit('F', sz); } } rfree(p); }
