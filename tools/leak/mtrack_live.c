#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <dlfcn.h>

/* The exact counter: live blocks and bytes at exit, counted from a header this interposer puts on
   every block it hands out.

   WHY A HEADER AND NOT A TABLE. The table this replaces had two defects that both came from being a
   second data structure that had to agree with the allocator: it filled up (2^21 slots, so a run at
   n=1,000,000 with three blocks per iteration saturated and a leak read as freed), and its delete
   left a hole that truncated probe chains (so a later free could miss its entry and the block stayed
   counted for ever). A header answers both by construction: the size is where the allocator put it,
   free finds it by arithmetic, and there is no capacity to run out of.

   LAYOUT: 32 bytes in front of every block, so the pointer a program sees stays 16-byte aligned.
   THE SIZE IS DERIVED, NOT CHOSEN: 16 bytes of allocator scratch plus the 16 the magic, the size
   class and the requested size need.

   THE MAGIC SITS AT OFFSET 16 AND MUST NOT MOVE TO 0. glibc writes its own tcache next/key into the
   first 16 bytes of a chunk the moment it is freed, so a magic kept there is destroyed by the free it
   is supposed to survive: the second free then reads garbage, takes the unknown-free path and hands
   glibc a pointer it never issued. Measured with the magic at offset 0: "munmap_chunk(): invalid
   pointer", SIGABRT (134). At offset 16 the poison outlives the free and the double free is counted.
   If someone shrinks this header to 16 bytes, that is the bug they reintroduce.

   TWO LIMITS OF THE POISON, measured, not implied away:
   - IT ONLY COVERS CHUNKS THAT STAY MAPPED. Above glibc's mmap threshold the chunk is unmapped on
     free, so the poison read faults: measured with a 4 MiB block freed twice, SIGSEGV (139), no
     report at all. Double-free detection therefore covers small blocks and not large ones.
   - IT CANNOT SEE A DOUBLE FREE THAT REUSED THE CHUNK. p freed, q malloc'd into the same address,
     then the stale p freed again: the header says LIVE because it is q's header now, so the counter
     decrements a block that is still allocated and reports fewer live blocks than exist. Measured:
     total=0 with q still live and writable, and double_free=0 - the under-count is SILENT. With no
     table there is no way to tell a stale pointer from a live one, so this is a limit, not a bug to
     be fixed here: a live count is only certified on a program with a clean allocator history, which
     is why the gate refuses to judge a row whose double_free count is not zero.
   The cost is 32 bytes per LIVE block, in this process only; the RSS lane runs without this shim.

   THE COUNTERS ARE INCREMENTAL. They are bumped when the block is handed out and decremented when it
   is freed, from the header of the block being freed. The exit report reads the counters, not the
   heap, so there is nothing to scan and nothing to miss. */

#define MAGIC_LIVE 0x52554c4bu /* 'RULK' - a live block this interposer owns */
#define MAGIC_FREE 0x52554652u /* 'RUFR' - freed, kept so a double free is visible */
#define HDR 32

static void *(*rmalloc)(size_t);
static void *(*rcalloc)(size_t, size_t);
static void *(*rrealloc)(void *, size_t);
static void (*rfree)(void *);
static int ready;

static unsigned long long live_cnt[257], live_by[257];
static unsigned long long live_total, live_bytes_total;
static unsigned long long unknown_free, double_free, saturated_class;
// EVERY ALLOCATION THIS SHIM SERVED, live or not. The live count says what is outstanding; it cannot
// say whether the shape allocated anything at all, and a freed row whose work was folded away reads
// 0/0 exactly like a row that frees correctly. This counter is the positive control the live count
// cannot be: a row declared to allocate k blocks per iteration must show at least k*n of these.
static unsigned long long allocs_total;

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

typedef struct { uint64_t pad0; uint64_t pad1; uint32_t magic; uint32_t cls; uint64_t req; } hdr; /* magic at offset 16 */

void *malloc(size_t n) {
  if (!ready) init();
  char *base = (char *)rmalloc(n + HDR);
  if (!base) return NULL;
  hdr *h = (hdr *)base;
  h->magic = MAGIC_LIVE; h->cls = class_of(n); h->req = (uint64_t)n;
  allocs_total++;
  account_add(n);
  return base + HDR;
}

void *calloc(size_t a, size_t b) {
  if (!ready) init();
  size_t n = a * b;
  if (b && n / b != a) return NULL; /* overflow: same answer the C library gives */
  /* DELEGATE TO THE REAL calloc, and never build it out of malloc + memset. gcc folds that pair
     straight back into a call to calloc, which is this function: the counter then tail-calls itself
     for ever with no stack growth and every program it is preloaded into hangs. PR #151 exists
     because that happened in the field, so the pair is not a style choice here. */
  char *base = (char *)rcalloc(1, n + HDR);
  if (!base) return NULL;
  hdr *h = (hdr *)base;
  h->magic = MAGIC_LIVE; h->cls = class_of(n); h->req = (uint64_t)n;
  allocs_total++;
  account_add(n);
  return base + HDR;
}

void free(void *p) {
  if (!ready) init();
  if (!p) return; /* free(NULL) is a no-op and NOT an unknown free */
  char *base = (char *)p - HDR;
  hdr *h = (hdr *)base;
  if (h->magic == MAGIC_FREE) { double_free++; return; } /* poison held: do not free it twice */
  if (h->magic != MAGIC_LIVE) { unknown_free++; rfree(p); return; }
  account_del((size_t)h->req);
  h->magic = MAGIC_FREE;
  rfree(base);
}

void *realloc(void *p, size_t n) {
  if (!ready) init();
  if (!p) return malloc(n);          /* realloc(NULL, n) is malloc */
  if (n == 0) { free(p); return NULL; } /* realloc(p, 0) is free */
  char *base = (char *)p - HDR;
  hdr *h = (hdr *)base;
  if (h->magic != MAGIC_LIVE) { unknown_free++; return rrealloc(p, n); }
  size_t old = (size_t)h->req;
  char *nb = (char *)rrealloc(base, n + HDR);
  if (!nb) return NULL; /* the old block is untouched and still counted */
  hdr *nh = (hdr *)nb;
  nh->magic = MAGIC_LIVE; nh->cls = class_of(n); nh->req = (uint64_t)n;
  /* The counters MOVE with the block: one out, one in, never two out or two in. */
  account_del(old);
  allocs_total++; /* a move is one new block */
  account_add(n);
  return nb + HDR;
}

__attribute__((destructor)) static void report(void) {
  static int done;
  if (done) return;
  done = 1;
  fprintf(stderr, "LIVE total=%llu bytes=%llu allocs=%llu\n", live_total, live_bytes_total, allocs_total);
  for (unsigned k = 0; k < 257; k++)
    if (live_cnt[k]) fprintf(stderr, "LIVE size=%u count=%llu bytes=%llu\n", k == 256 ? 99999 : k*16, live_cnt[k], live_by[k]);
  fprintf(stderr, "LIVE unknown_free=%llu double_free=%llu\n", unknown_free, double_free);
}

/* Query on demand: a program that leaves through _exit() never reaches the destructor. */
void mtrack_now(void) { report(); }
