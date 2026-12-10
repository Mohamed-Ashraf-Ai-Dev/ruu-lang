/* Live-by-site: allocations in [MTRK_LO, MTRK_HI] are tracked exactly (ptr -> site), and at exit
   the live blocks and bytes per site are printed with one representative backtrace. */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <execinfo.h>
#include <dlfcn.h>
#include <execinfo.h>
#include <link.h>

#define CAP (1u<<21)
#define NSITE 20000
static struct { void *p; unsigned int site; unsigned int sz; } tab[CAP];
static struct { unsigned long h; unsigned long bt[14]; unsigned long long cnt, byt; } sites[NSITE];
static int nsites;
static unsigned long lo = 33, hi = 1024, base;
static void *(*rmalloc)(size_t); static void *(*rcalloc)(size_t,size_t); static void *(*rrealloc)(void*,size_t); static void (*rfree)(void*);
static int ready;
/* THE STACK RANGE, from /proc/self/maps. The backtrace walk below reads fp[0] and fp[1] through a
 * frame-pointer chain, and a binary built without frame pointers hands it garbage: measured, this shim
 * SIGSEGVs (139) on the Masrofy frame loop with no output at all, while mtrack_live and dfree run the
 * same binary and agree. The walk is only allowed inside the thread stack the kernel mapped. */
static unsigned long stk_lo, stk_hi;
static unsigned long long walk_refused;
static void find_stack(void) {
  static int done;
  if (done) return;
  done = 1;
  /* CALLED ONLY AFTER ready IS SET: fopen allocates, and an allocation during init re-enters init. */
  FILE *f = fopen("/proc/self/maps", "r");
  if (!f) return;
  char line[512];
  while (fgets(line, sizeof line, f)) {
    if (!strstr(line, "[stack]")) continue;
    unsigned long a = 0, b = 0;
    if (sscanf(line, "%lx-%lx", &a, &b) == 2) { stk_lo = a; stk_hi = b; }
    break;
  }
  fclose(f);
}

static unsigned long exe_hi;
static int phdr_cb(struct dl_phdr_info *i, size_t s, void *d) { (void)s; (void)d;
  if (i->dlpi_name && i->dlpi_name[0]=='\0') {
    base = (unsigned long)i->dlpi_addr;
    /* The executable's own address range, so a frame can be labelled as the program's or not. A site
       keyed on the program's frames must not be compared through the shim's or libc's frames: those
       move with ASLR on every run and made an identical attribution read as a changing one. */
    unsigned long end = 0;
    for (int j = 0; j < i->dlpi_phnum; j++) {
      unsigned long e = (unsigned long)i->dlpi_phdr[j].p_vaddr + (unsigned long)i->dlpi_phdr[j].p_memsz;
      if (e > end) end = e;
    }
    exe_hi = base + end;
    return 1;
  }
  return 0;
}
static int is_program(unsigned long a) { return a >= base && a < exe_hi; }
static void init(void) {
  rmalloc = dlsym(RTLD_NEXT,"malloc"); rcalloc = dlsym(RTLD_NEXT,"calloc");
  rrealloc = dlsym(RTLD_NEXT,"realloc"); rfree = dlsym(RTLD_NEXT,"free");
  dl_iterate_phdr(phdr_cb, NULL);
  const char *a = getenv("MTRK_LO"), *b = getenv("MTRK_HI");
  if (a) lo = strtoul(a, NULL, 10);
  if (b) hi = strtoul(b, NULL, 10);
  ready = 1;
  find_stack(); /* after ready: fopen allocates and would otherwise re-enter init */
}
static unsigned site_of(unsigned long *bt, int k) {
  unsigned long h = 1469598103934665603UL;
  /* bt[0] is put(), bt[1] the interposed entry, bt[2] backtrace()'s caller: none of them is the program.
   The site is hashed from bt[3] so the key is the program's own frames, not this shim's. */
  for (int i = 3; i < k && i < 12; i++) h = (h ^ (bt[i])) * 1099511628211UL;
  for (int i = 0; i < nsites; i++) if (sites[i].h == h) return i;
  if (nsites >= NSITE) return 0;
  sites[nsites].h = h;
  for (int i = 0; i < 14; i++) sites[nsites].bt[i] = (i < k ? bt[i] : 0);
  return nsites++;
}
static __thread int inbt;
static __thread int in_walk;
static void put(void *p, unsigned sz) {
  if (inbt) return; 
  if (!p || sz < lo || sz > hi) return;
  inbt = 1; void *bt[14]; int k = 0;
  /* backtrace() WALKS THE UNWIND TABLES, so it is correct on a binary built without frame pointers -
   * which the app is, and which is why the frame-pointer walk refused every step (473,492 refusals on
   * the Masrofy frame loop). It can allocate and take a lock, so a separate flag blocks re-entry into
   * this function for the duration: an allocation inside the walker must not start another walk. */
  if (!in_walk) { in_walk = 1; k = backtrace(bt, 14); in_walk = 0; }
  if (k <= 0) { bt[0] = (void*)put; k = 1; }
  inbt = 0;
  unsigned s = site_of((unsigned long*)bt, k);
  unsigned h = ((unsigned long)p >> 4) & (CAP - 1);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h+i) & (CAP-1);
    if (tab[j].p == p) { tab[j].site = s; tab[j].sz = sz; return; }
    if (!tab[j].p) { tab[j].p = p; tab[j].site = s; tab[j].sz = sz; return; }
  }
}
static void del(void *p) {
  if (!p) return;
  unsigned h = ((unsigned long)p >> 4) & (CAP - 1);
  for (unsigned i = 0; i < 4096; i++) {
    unsigned j = (h+i) & (CAP-1);
    if (tab[j].p == p) { tab[j].p = 0; return; }
    if (!tab[j].p) return;
  }
}
void *malloc(size_t n) { if (!ready) init(); void *p = rmalloc(n); put(p,(unsigned)n); return p; }
void *calloc(size_t a, size_t b) { if (!ready) init(); void *p = rcalloc(a,b); put(p,(unsigned)(a*b)); return p; }
void *realloc(void *q, size_t n) { if (!ready) init(); del(q); void *p = rrealloc(q,n); put(p,(unsigned)n); return p; }
void free(void *p) { if (!ready) init(); del(p); rfree(p); }
#include <dlfcn.h>
__attribute__((destructor)) static void report(void) {
  for (unsigned i = 0; i < CAP; i++) if (tab[i].p) { sites[tab[i].site].cnt++; sites[tab[i].site].byt += tab[i].sz; }
  if (walk_refused) fprintf(stderr, "SITE walk_refused=%llu (a frame pointer left the stack; those sites carry a short backtrace)\n", walk_refused);
  for (int i = 0; i < nsites; i++) if (sites[i].cnt) {
    /* RAW OFFSETS, NOT SYMBOLS. dladdr allocates and is slow enough to change what is being measured,
     * so the tracer prints base-relative addresses and they are resolved afterwards with addr2line
     * against the same binary. */
    fprintf(stderr, "SITE cnt=%llu bytes=%llu bt=", sites[i].cnt, sites[i].byt);
    for (int j = 0; j < 12; j++) { unsigned long a = sites[i].bt[j]; if (!a) break;
      /* A program frame prints as its base-relative offset; any other frame (this shim, libc) prints
         with a leading '~' so a reader can tell which frames the attribution is actually keyed on. */
      if (is_program(a)) fprintf(stderr, "%lx<", a - base); else fprintf(stderr, "~%lx<", a); }
    fprintf(stderr, "\n");
  }
}
