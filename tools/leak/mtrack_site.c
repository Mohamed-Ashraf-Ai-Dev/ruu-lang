/* Live-by-site: allocations in [MTRK_LO, MTRK_HI] are tracked exactly (ptr -> site), and at exit
   the live blocks and bytes per site are printed with one representative backtrace. */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <dlfcn.h>
#include <execinfo.h>
#include <link.h>

#define CAP (1u<<21)
#define NSITE 20000
static struct { void *p; unsigned int site; unsigned int sz; } tab[CAP];
static struct { unsigned long h; unsigned long bt[14]; unsigned long long cnt, byt; } sites[NSITE];
static int nsites;
static unsigned long lo = 1, hi = 100000000, base;  /* full range by default: a window that hides blocks must be asked for */
static void *(*rmalloc)(size_t); static void *(*rcalloc)(size_t,size_t); static void *(*rrealloc)(void*,size_t); static void (*rfree)(void*);
static int ready; static int inbt_warm;

static int phdr_cb(struct dl_phdr_info *i, size_t s, void *d) { (void)s; (void)d; if (i->dlpi_name && i->dlpi_name[0]=='\0') { base = (unsigned long)i->dlpi_addr; return 1; } return 0; }
static void init(void) {
  rmalloc = dlsym(RTLD_NEXT,"malloc"); rcalloc = dlsym(RTLD_NEXT,"calloc");
  rrealloc = dlsym(RTLD_NEXT,"realloc"); rfree = dlsym(RTLD_NEXT,"free");
  dl_iterate_phdr(phdr_cb, NULL);
  const char *a = getenv("MTRK_LO"), *b = getenv("MTRK_HI");
  if (a) lo = strtoul(a, NULL, 10);
  if (b) hi = strtoul(b, NULL, 10);
  ready = 1;
  inbt_warm = 1; { void *w[4]; backtrace(w, 4); } inbt_warm = 0;
}
static unsigned site_of(unsigned long *bt, int k) {
  unsigned long h = 1469598103934665603UL;
  for (int i = 1; i < k && i < 12; i++) h = (h ^ (bt[i])) * 1099511628211UL;
  for (int i = 0; i < nsites; i++) if (sites[i].h == h) return i;
  if (nsites >= NSITE) return 0;
  sites[nsites].h = h;
  for (int i = 0; i < 14; i++) sites[nsites].bt[i] = (i < k ? bt[i] : 0);
  return nsites++;
}
static __thread int inbt;
static void put(void *p, unsigned sz) {
  if (inbt || inbt_warm) return; 
  if (!p) return;
  if (sz < lo || sz > hi) {
    /* outside the window: remember the block (site = EXCL) so that, at exit, any still live is reported */
    unsigned h0 = ((unsigned long)p >> 4) & (CAP - 1);
    for (unsigned i = 0; i < 4096; i++) {
      unsigned j = (h0 + i) & (CAP - 1);
      if (tab[j].p == p || !tab[j].p) { tab[j].p = p; tab[j].site = 0xFFFFFFFFu; tab[j].sz = sz; return; }
    }
    return;
  }
  inbt = 1; void *bt[14]; int k = backtrace(bt, 14); inbt = 0;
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
  unsigned long long xc = 0, xb = 0;
  for (unsigned i = 0; i < CAP; i++) if (tab[i].p) {
    if (tab[i].site == 0xFFFFFFFFu) { xc++; xb += tab[i].sz; continue; }
    sites[tab[i].site].cnt++; sites[tab[i].site].byt += tab[i].sz;
  }
  if (xc) fprintf(stderr, "WARNING: MTRK_LO=%lu MTRK_HI=%lu excluded %llu live blocks (%llu bytes) from the SITE lines below; they are NOT in any site total. Use MTRK_LO=1 MTRK_HI=100000000 for the whole heap.\n", lo, hi, xc, xb);
  for (int i = 0; i < nsites; i++) if (sites[i].cnt) {
    fprintf(stderr, "SITE cnt=%llu bytes=%llu bt=", sites[i].cnt, sites[i].byt);
    for (int j = 2; j < 12; j++) { unsigned long a = sites[i].bt[j]; if (!a) break; Dl_info d; if (dladdr((void*)a, &d) && d.dli_sname) fprintf(stderr, "%s+%lx<", d.dli_sname, a - (unsigned long)d.dli_saddr); else if (dladdr((void*)a,&d)) fprintf(stderr, "[%s]%lx<", d.dli_fname?d.dli_fname:"?", a-(unsigned long)d.dli_fbase); else fprintf(stderr, "?<"); }
    fprintf(stderr, "\n");
  }
}
