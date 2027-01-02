// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A READ OR WRITE AFTER FREE, MADE TO FAULT. On free this shim mprotects the block PROT_NONE and
// never hands it back, so the next read or write of that address dies in the handler below with the
// address AND the instruction that touched it. That is the one failure mode no counter in this tree
// can see: the leak gate counts blocks and bytes and is blind to a block that WAS freed, and dfree.c
// tracks the live set rather than a free history, so it fires on a double free and says nothing about
// a read after it. tests/run-tests.mjs rules out ASAN (zig 0.17.1 ships no ASAN runtime and the box
// has no clang) and -fsanitize=undefined does not see a use-after-free either, so this file is it.
//
// BLOCKS COME FROM AN ARENA THIS SHIM OWNS. The first two versions kept the real allocator and
// aligned the returned pointer up to a page inside a larger block. That version was WRONG, and the
// way it was wrong is the reason for this file's shape: the protected page lay INSIDE a chunk the
// allocator still owned, so glibc's own _int_free, walking to the next chunk, read a size field in a
// page the shim had protected and the shim reported it as a use-after-free in the program. The reader
// was libc at ripoff=0xa4499 - "mov 0x8(%rax),%rdx / and $-8,%rdx / cmp %rdx,0x888(%rbx)", the
// next-chunk size check - and objdump, not a debugger, is what named it. A detector whose own pages
// are inside the allocator's heap cannot certify anything, so the arena is mmap'd by this file and
// the allocator never sees it.
//
// EVERY BLOCK ENDS AT A PAGE BOUNDARY AND IS FOLLOWED BY A GUARD PAGE, so the same run catches an
// OVER-READ as well as a use-after-free: reading one byte past the end of a live block lands in the
// guard page and faults. That is deliberate - a fix that made the shim blind to over-reads would
// trade one silent failure for another.
//
// THE OVER-READ AND ITS CONTROL ARE THE PROOF THAT FIXING THE FALSE POSITIVE DID NOT CREATE A FALSE
// NEGATIVE. Moving the blocks into an arena is a change to the allocator, and a change to the
// allocator can make a detector quieter rather than more correct: every block could have stopped
// being protected and a clean run would look exactly like a clean program. So the check is two-sided
// and neither half stands alone - malloc(16), write p[0] and p[15], read p[16] must read class B and
// exit 4, and the SAME program reading p[15] must read fires=0, exit 0 and print the byte. The first
// half says the guard still bites; the second says it does not bite a legal read. A run of this
// shim that reports no fault means something only because both halves are in the record.
// LIMITS, stated so nobody reads more into a clean run than it says:
//   - the guard sits at the 16-BYTE-ROUNDED size, because malloc must return a 16-byte-aligned
//     pointer. A read between the requested size and that boundary is inside the block's own page
//     and does NOT fault; a read past the rounded size does. The handler names that padding as
//     class P rather than pretending it is an over-read.
//   - one guard page, so an over-read longer than a page can pass into the next block.
//   - freed blocks are never reused, so the arena grows; it is mmap'd MAP_NORESERVE and only touched
//     pages cost memory, which is what makes a targeted instrument of it rather than a suite runner.
//   - the loader's allocations happen before this shim's constructor, so they come from the real
//     allocator and are forwarded back to it untouched: that is what stops the _dl_allocate_tls fault
//     an earlier version hit when it replaced malloc outright.
//
//   cc -shared -fPIC -O1 -o tools/leak/mprotect_uaf.so tools/leak/mprotect_uaf.c
//   LD_PRELOAD=tools/leak/mprotect_uaf.so ./program <args>
// A run with no fault prints `MPROTECT_UAF fires=0` at exit and exits 0; a fault prints a class line
// and exits 4. Classes:
//   A inside the requested bytes of a freed block   - a use-after-free
//   B past the end, in the guard page               - an over-read, with the exact byte count
//   P past the requested size but inside the 16-byte rounding - reported, not claimed as an over-read
//   U before the block's first byte                 - an under-read
//   N no block matches the address                  - not attributable to this shim
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <signal.h>
#include <unistd.h>
#include <dlfcn.h>
#include <ucontext.h>
#include <execinfo.h>
#include <sys/mman.h>

#define PG 4096UL
#define CHUNK (256UL * 1024 * 1024)

// THE REAL ALLOCATOR, BY NAME. dlsym allocates, and resolving it from inside malloc re-entered a
// half-initialised shim; these symbols resolve at load time and never allocate.
extern void *__libc_malloc(size_t);
extern void *__libc_calloc(size_t, size_t);
extern void *__libc_realloc(void *, size_t);
extern void __libc_free(void *);

static int ready;
static unsigned char *bump, *bump_end;

typedef struct { unsigned char *lo, *hi; } reg;
static reg regs[64];
static int nregs;

typedef struct { unsigned char *base; size_t size, padded; int k, freed; void *frames[6]; } blk;
static blk *bl;
static unsigned long bn, bcap;
static int in_bt;

static void say(const char *s, size_t n) { ssize_t w = write(2, s, n); (void)w; }

static void arena_grow(void) {
  void *m = mmap(NULL, CHUNK, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (m == MAP_FAILED) { static const char e[] = "MPROTECT_UAF arena mmap failed\n"; say(e, sizeof e - 1); _exit(3); }
  if (nregs < 64) { regs[nregs].lo = (unsigned char *)m; regs[nregs].hi = (unsigned char *)m + CHUNK; nregs++; }
  bump = (unsigned char *)m;
  bump_end = (unsigned char *)m + CHUNK;
}

static int in_arena(void *p) {
  unsigned char *q = (unsigned char *)p;
  for (int i = 0; i < nregs; i++) if (q >= regs[i].lo && q < regs[i].hi) return 1;
  return 0;
}

static blk *find(void *p) {
  for (unsigned long i = bn; i-- > 0;) if (bl[i].base == (unsigned char *)p) return &bl[i];
  return NULL;
}

static void record(unsigned char *base, size_t n, size_t padded) {
  if (bn == bcap) {
    unsigned long nc = bcap ? bcap * 2 : 8192;
    blk *nb = (blk *)__libc_malloc(nc * sizeof(blk));
    if (!nb) return;
    if (bl) memcpy(nb, bl, bn * sizeof(blk));
    bl = nb;
    bcap = nc;
  }
  blk *b = &bl[bn++];
  b->base = base; b->size = n; b->padded = padded; b->freed = 0;
  // THE ALLOCATION CHAIN, taken once and guarded: backtrace allocates on its first call, which would
  // come straight back through this function.
  int k = 0;
  if (!in_bt) { in_bt = 1; k = backtrace(b->frames, 6); in_bt = 0; }
  b->k = k;
}

static void on_fault(int sig, siginfo_t *si, void *uc) {
  (void)sig;
  unsigned long rip = 0;
#if defined(__x86_64__)
  rip = (unsigned long)((ucontext_t *)uc)->uc_mcontext.gregs[REG_RIP];
#endif
  Dl_info di; memset(&di, 0, sizeof di);
  if (rip) dladdr((void *)rip, &di);
  char line[420];
  unsigned long ripoff = rip - (unsigned long)(di.dli_fbase ? di.dli_fbase : 0);
  int n = snprintf(line, sizeof line,
                   "MPROTECT_UAF access-after-free at %p rip=%p ripoff=0x%lx in=%s sym=%s\n",
                   si->si_addr, (void *)rip, ripoff,
                   di.dli_fname ? di.dli_fname : "?", di.dli_sname ? di.dli_sname : "?");
  if (n > 0) say(line, (size_t)n);

  unsigned char *p = (unsigned char *)si->si_addr;
  int matched = 0;
  for (unsigned long j = bn; j-- > 0;) {
    blk *b = &bl[j];
    unsigned char *base = b->base;
    unsigned char *guard = base + b->padded;
    if (p < base || p >= guard + PG) continue;
    matched = 1;
    unsigned long off = (unsigned long)(p - base);
    const char *cls; char why[240];
    if (off < b->size) {
      cls = "A";
      snprintf(why, sizeof why, "inside the requested %lu bytes of a %s block: %s",
               (unsigned long)b->size, b->freed ? "FREED" : "LIVE",
               b->freed ? "a use-after-free" : "not a use-after-free");
    } else if (off < b->padded) {
      cls = "P";
      snprintf(why, sizeof why, "%lu bytes past the requested %lu, inside the 16-byte rounding to %lu: reported, not claimed as an over-read",
               off - (unsigned long)b->size, (unsigned long)b->size, (unsigned long)b->padded);
    } else if (off < b->padded + PG) {
      cls = "B";
      snprintf(why, sizeof why, "reading byte %lu past the last legal byte of a %lu-byte %s block (guard page): an OVER-READ",
               off - (unsigned long)b->size + 1, (unsigned long)b->size, b->freed ? "FREED" : "LIVE");
    } else {
      cls = "U";
      snprintf(why, sizeof why, "before the first byte of the block: an UNDER-READ");
    }
    n = snprintf(line, sizeof line, "MPROTECT_UAF class=%s %s\n", cls, why);
    if (n > 0) say(line, (size_t)n);
    n = snprintf(line, sizeof line, "MPROTECT_UAF block base=%p size=%lu faultoff=%lu\n",
                 (void *)base, (unsigned long)b->size, off);
    if (n > 0) say(line, (size_t)n);
    for (int i = 0; i < b->k && i < 6; i++) {
      void *f = b->frames[i];
      Dl_info fi; memset(&fi, 0, sizeof fi);
      dladdr(f, &fi);
      n = snprintf(line, sizeof line, "MPROTECT_UAF alloc[%d] %p off=%p in=%s sym=%s\n", i, f,
                   (void *)((unsigned long)f - (unsigned long)(fi.dli_fbase ? fi.dli_fbase : 0)),
                   fi.dli_fname ? fi.dli_fname : "?", fi.dli_sname ? fi.dli_sname : "?");
      if (n > 0) say(line, (size_t)n);
    }
    break;
  }
  if (!matched) { static const char e[] = "MPROTECT_UAF class=N no block matches this address\n"; say(e, sizeof e - 1); }
  _exit(4);
}

__attribute__((constructor)) static void boot(void) {
  if (ready) return;
  struct sigaction sa; memset(&sa, 0, sizeof sa);
  sa.sa_sigaction = on_fault; sa.sa_flags = SA_SIGINFO; sigemptyset(&sa.sa_mask);
  sigaction(SIGSEGV, &sa, NULL);
  sigaction(SIGBUS, &sa, NULL);
  arena_grow();
  ready = 1;
}

__attribute__((destructor)) static void report(void) {
  static const char e[] = "MPROTECT_UAF fires=0\n";
  say(e, sizeof e - 1);
}

void *malloc(size_t n) {
  if (!ready) return __libc_malloc(n);
  size_t padded = (n + 15) & ~(size_t)15;
  if (!padded) padded = 16;
  size_t pages = (padded + PG - 1) / PG;
  size_t need = (pages + 1) * PG;
  if (!bump || (size_t)(bump_end - bump) < need) arena_grow();
  unsigned char *start = bump;
  unsigned char *guard = start + pages * PG;
  unsigned char *base = guard - padded;
  bump = guard + PG;
  mprotect(guard, PG, PROT_NONE);
  record(base, n, padded);
  return base;
}

void *calloc(size_t a, size_t b) {
  size_t n = a * b;
  void *p = malloc(n);
  if (p) memset(p, 0, n);
  return p;
}

void free(void *p) {
  if (!p) return;
  if (!ready || !in_arena(p)) { __libc_free(p); return; }
  blk *b = find(p);
  if (!b) { static const char e[] = "MPROTECT_UAF free of a pointer into the arena that is not a block base\n"; say(e, sizeof e - 1); _exit(3); }
  if (b->freed) { static const char e[] = "MPROTECT_UAF double free (dfree.c is the instrument for this one)\n"; say(e, sizeof e - 1); return; }
  b->freed = 1;
  unsigned char *start = (unsigned char *)((unsigned long)b->base & ~(PG - 1));
  size_t pages = (b->padded + PG - 1) / PG;
  mprotect(start, pages * PG, PROT_NONE);
}

void *realloc(void *q, size_t n) {
  if (!q) return malloc(n);
  if (!ready || !in_arena(q)) return __libc_realloc(q, n);
  blk *b = find(q);
  if (!b || b->freed) return NULL;
  size_t old = b->size;
  void *p = malloc(n);
  if (p) memcpy(p, q, old < n ? old : n);
  free(q);
  return p;
}
