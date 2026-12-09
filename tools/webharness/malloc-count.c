// malloc-count: count allocations and frees at the libc boundary, as two separate columns.
//
// Why this exists. The language's own leak figure is a live-block count from inside the runtime, so a
// program that allocates and never frees shows up in it only as a number that keeps growing - and nobody
// was watching it on a physics program. This counts at the boundary instead: every malloc, calloc and
// realloc is one block, every free of a non-null pointer is one free, and the two are printed side by
// side. A leak is then visible as allocations running ahead of frees, and the same program built with and
// without a compiler fix shows the same allocation count and a different free count, which is exactly the
// difference that a single "live" figure hides.
//
// It needs no special build. Any dynamically linked program works: the llvm backend's default output is
// dynamically linked against libc, so this is the whole invocation.
//
//   zig cc -shared -fPIC -o /tmp/malloc-count.so tools/webharness/malloc-count.c -ldl
//   LD_PRELOAD=/tmp/malloc-count.so ./program
//
// or, for a Ruu program in one step:
//
//   tools/webharness/malloc-count.sh examples/game/physics_play.ruu
//
// Healthy output looks like this, on stderr, after the program's own output:
//
//   MALLOC alloc_blocks 50006 free_blocks 50002 total_bytes 9844442
//
// What "healthy" means depends on the arm, and it is never "the two numbers are equal": a program that
// keeps its world alive at exit legitimately leaves blocks unfreed. The measurement is the DIFFERENCE
// between two builds of the same program, or between two arms of one program, never the absolute figure.
// A compiler fix that frees a list it used to drop shows up as the same alloc_blocks and a larger
// free_blocks; anything else means the arm did not exercise the site.
//
// Known limits, stated so nobody reads more into a number than is there. realloc counts as one allocation
// of the new size and does not subtract the old one, so total_bytes overstates a program that reallocs a
// lot; only alloc_blocks and free_blocks are compared between arms. Static binaries ignore LD_PRELOAD
// entirely and print nothing, which is a signal in itself: no line means the counter did not load.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>

static void* (*real_malloc)(size_t);
static void* (*real_calloc)(size_t, size_t);
static void* (*real_realloc)(void*, size_t);
static void (*real_free)(void*);
static int initialising = 0;
static long alloc_blocks = 0, free_blocks = 0, total_bytes = 0;

static void init(void) {
  if (real_malloc || initialising) return;
  initialising = 1;
  real_malloc = dlsym(RTLD_NEXT, "malloc");
  real_calloc = dlsym(RTLD_NEXT, "calloc");
  real_realloc = dlsym(RTLD_NEXT, "realloc");
  real_free = dlsym(RTLD_NEXT, "free");
  initialising = 0;
}

void* malloc(size_t n) { init(); if (!real_malloc) return NULL; alloc_blocks++; total_bytes += (long)n; return real_malloc(n); }
void* calloc(size_t a, size_t b) { init(); if (!real_calloc) return NULL; alloc_blocks++; total_bytes += (long)(a * b); return real_calloc(a, b); }
void* realloc(void* p, size_t n) { init(); if (!real_realloc) return NULL; alloc_blocks++; total_bytes += (long)n; return real_realloc(p, n); }
void free(void* p) { init(); if (!real_free) return; if (p) free_blocks++; real_free(p); }

__attribute__((destructor)) static void report(void) {
  fprintf(stderr, "MALLOC alloc_blocks %ld free_blocks %ld total_bytes %ld\n", alloc_blocks, free_blocks, total_bytes);
}
