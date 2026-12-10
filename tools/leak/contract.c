/* The allocator contract the counter must get right, one mode per case. No stdio: the program prints
   nothing, so every block the counter sees is one this file asked for. The mode is argv[1]. */
#include <stdlib.h>
#include <string.h>

/* The blocks this fixture allocates are held here. A pointer that only ever lives in a local can be
   optimized away together with its allocation, and a fixture whose allocation vanished reports zero
   blocks - which is exactly what a clean run reports. The store through a volatile object cannot be
   removed, so the allocation cannot be either, whatever optimization level the build uses. */
static void *volatile held[16];
static void hold(void *p) { static int k; held[k++ & 15] = p; }

int main(int argc, char **argv) {
  const char *m = argc > 1 ? argv[1] : "baseline";
  if (!strcmp(m, "malloc-10")) {
    for (int i = 0; i < 10; i++) { void *p = malloc(8); if (!p) return 1; hold(p); ((char *)p)[0] = (char)i; }
  } else if (!strcmp(m, "calloc-zero")) {
    /* Dirty the heap first. Fresh pages from the OS are already zero, so a calloc that forgot to zero
       passes on a quiet heap - measured: dropping the memset left this mode green. */
    /* Same size as the calloc that follows, so the freed block is the one calloc is handed back. */
    unsigned char *dirty = malloc(8);
    if (!dirty) return 1; hold(dirty);
    for (int k = 0; k < 8; k++) dirty[k] = 0xFF;
    free(dirty);
    for (int i = 0; i < 10; i++) {
      unsigned char *p = calloc(8, 1);
      if (!p) return 1; hold(p);
      for (int k = 0; k < 8; k++) if (p[k]) return 2; /* calloc must zero the program's bytes */
    }
  } else if (!strcmp(m, "realloc-move")) {
    void *p = malloc(8);
    if (!p) return 1; hold(p);
    void *q = realloc(p, 1 << 16); /* large enough that the block moves */
    if (!q) return 1; hold(q);
    ((char *)q)[0] = 1;
  } else if (!strcmp(m, "realloc-null")) {
    void *p = realloc(NULL, 8); /* is malloc */
    if (!p) return 1; hold(p);
    ((char *)p)[0] = 1;
  } else if (!strcmp(m, "realloc-zero")) {
    void *p = malloc(8);
    if (!p) return 1; hold(p);
    void *q = realloc(p, 0); /* is free */
    if (q) return 3;
  } else if (!strcmp(m, "free-null")) {
    free(NULL); /* a no-op, and NOT an unknown free */
  } else if (!strcmp(m, "double-free")) {
    void *p = malloc(8);
    if (!p) return 1; hold(p);
    free(p);
    free(p); /* the poison must catch this: one double_free, live count unchanged by the second */
  } else if (!strcmp(m, "double-free-big")) {
    /* Above glibc's mmap threshold: the chunk is unmapped on free, so the poison read in free() is a
       read of unmapped memory. This mode exists to record what actually happens at that size. */
    void *p = malloc(4 << 20);
    if (!p) return 1; hold(p);
    ((char *)p)[0] = 1;
    free(p);
    free(p);
  } else if (!strcmp(m, "reuse-then-double-free")) {
    /* p is freed, q reuses the same chunk, then the STALE p is freed again. The header says LIVE
       because it is q's header now, so the counter decrements a block that is still allocated. */
    void *p = malloc(64);
    if (!p) return 1; hold(p);
    free(p);
    void *q = malloc(64);
    if (!q) return 1; hold(q);
    ((char *)q)[0] = 7;
    free(p); /* stale */
    ((char *)q)[0] = 9; /* q is still live and still writable */
  } else if (!strcmp(m, "abort-signal")) {
    /* A child that dies by signal without ever reaching its end, so it prints no LIVE line. This is
       the shape that would be read as a perfect non-leak if a missing total parsed as 0/0; it exists
       to make the gate prove it refuses instead. */
    void *p = malloc(8);
    if (!p) return 1; hold(p);
    ((char *)p)[0] = 1;
    abort();
  } else if (!strcmp(m, "baseline")) {
    /* nothing */
  } else {
    return 4;
  }
  return 0;
}
