// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A POISON RUN: every block a program frees has its pages made inaccessible, so a READ of a freed block
// is a SIGSEGV instead of a silently plausible number. The corpus compares exit code and stdout, so a
// use-after-free that prints the right answer passes every comparison it makes; MALLOC_PERTURB_ is set
// in the harness today and nothing asserts on it, which is the same hole with a byte pattern in it.
//
// HOW: every allocation is its own mmap, so a block's pages hold nothing else; free() mprotects those
// pages PROT_NONE and puts the record in a FIFO quarantine, and only when the quarantine is full does
// the oldest block get unmapped - so a stale read traps for the next QUAR frees rather than only until
// the next allocation. Memory is bounded by the live blocks plus QUAR pages.
//
// LIMITS, stated because a poison run that cannot fire on the shape it was built for is a green that
// measures nothing:
//   - a shape whose block is STACK-allocated has no free() to poison. That is the block-scoped struct
//     reference (`{ let q = P { n: 7 }; let b = &q; out.push(b); }`): four allocas, zero mallocs, so it
//     is a use-after-scope of a stack frame and needs a stack sanitizer inside the compiler, not this;
//   - a block that is never freed cannot be poisoned, so a LEAK is out of this instrument's class by
//     construction - the memory is never freed, so nothing poisons it;
//   - a stale read that the optimiser removes never happens;
//   - a block freed longer ago than QUAR frees has been unmapped, which still traps, but a stale read
//     of memory that was never ours (static or stack) cannot be caught here at all;
//   - this interposes malloc, so only the native (llvm) program runs under it. The interpreter, js and
//     wasm are not covered.
// Exit codes the runner distinguishes: the program's own, or a signal (139 = SIGSEGV from a poisoned
// read), or 3 = the live set outgrew the arena cap, which is not a finding.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>
#define QUAR 4096
#define TABLE (1u << 20)
#define ARENA_CAP (768u << 20)
struct rec { void *p; size_t len; };
static struct rec tab[TABLE];
static struct rec quar[QUAR];
static size_t qhead, qcount, mapped, PS;
static int ready, in_init;
static void *(*rmmap)(void *, size_t, int, int, int, off_t);
static int (*rmunmap)(void *, size_t);
static int (*rmprotect)(void *, size_t, int);
static char boot[1 << 16];
static size_t bootused;
static void init(void) {
  if (ready) return;
  in_init = 1;
  PS = (size_t)sysconf(_SC_PAGESIZE);
  rmmap = dlsym(RTLD_NEXT, "mmap");
  rmunmap = dlsym(RTLD_NEXT, "munmap");
  rmprotect = dlsym(RTLD_NEXT, "mprotect");
  in_init = 0;
  ready = 1;
}
static size_t slot(void *p) {
  uintptr_t k = (uintptr_t)p >> 12;
  size_t i = (size_t)((k * 2654435761u) & (TABLE - 1));
  while (tab[i].p && tab[i].p != p) i = (i + 1) & (TABLE - 1);
  return i;
}
static void *arena(size_t len) {
  if (mapped + len > ARENA_CAP) { static const char m[] = "poison: arena full\n"; ssize_t w = write(2, m, sizeof m - 1); (void)w; _exit(3); }
  void *p = rmmap(0, len, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
  if (p == MAP_FAILED) _exit(3);
  mapped += len;
  return p;
}
static int is_boot(void *p) { return (char *)p >= boot && (char *)p < boot + sizeof boot; }
static void *poison_alloc(size_t size) {
  if (!ready) init();
  if (!size) size = 1;
  size_t len = (size + PS - 1) & ~(PS - 1);
  void *p = arena(len);
  size_t i = slot(p);
  tab[i].p = p; tab[i].len = len;
  return p;
}
static void poison_free(void *p) {
  if (!p) return;
  if (!ready) { if (is_boot(p)) return; init(); }
  if (is_boot(p)) return;
  size_t i = slot(p);
  if (tab[i].p != p) return;
  size_t len = tab[i].len;
  tab[i].p = 0;
  rmprotect(p, len, PROT_NONE);
  if (qcount == QUAR) { struct rec old = quar[qhead]; rmunmap(old.p, old.len); mapped -= old.len; qcount--; }
  size_t q = (qhead + qcount) % QUAR;
  quar[q].p = p; quar[q].len = len; qcount++;
}
void *malloc(size_t n) {
  // ONLY AN ALLOCATION MADE BY dlsym ITSELF gets bootstrap memory. Serving the first caller after
  // init returned it too, which handed the program a block free() then refused to poison - the run
  // would have measured nothing and reported a clean program.
  if (!ready) {
    if (in_init) { void *p = boot + bootused; bootused += (n + 15) & ~(size_t)15; if (bootused <= sizeof boot) return p; }
    init();
  }
  return poison_alloc(n);
}
void free(void *p) { poison_free(p); }
void *calloc(size_t a, size_t b) { size_t n = a * b; if (!n) n = 1; return poison_alloc(n); }
void *realloc(void *p, size_t n) {
  if (!p) return poison_alloc(n);
  size_t i = slot(p);
  if (tab[i].p != p) return poison_alloc(n);
  size_t old = tab[i].len;
  void *q = poison_alloc(n);
  memcpy(q, p, old < n ? old : n);
  poison_free(p);
  return q;
}
size_t malloc_usable_size(void *p) { if (!p) return 0; size_t i = slot(p); return tab[i].p == p ? tab[i].len : 0; }
int posix_memalign(void **out, size_t align, size_t n) { (void)align; *out = poison_alloc(n); return *out ? 0 : 12; }
void *memalign(size_t align, size_t n) { (void)align; return poison_alloc(n); }
void *aligned_alloc(size_t align, size_t n) { (void)align; return poison_alloc(n); }
void *valloc(size_t n) { return poison_alloc(n); }
