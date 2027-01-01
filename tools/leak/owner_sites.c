// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE OWNER-SITE ALLOCATION COUNTER. A leak gate that counts blocks and bytes can say a program
// leaks 369 blocks per frame and cannot say who allocated them; this can, and it is in the tree
// because an instrument in a scratch directory is an instrument nobody can re-run - which is how the
// measuring-path row spent days carrying five owner figures with no source behind them.
//
// Build it with tools/leak/owner_sites.sh, which also builds the program it measures with
// --mode=debug (the release artifact is stripped, so there is nothing to symbolize against).
// Each bucket is the whole 6-frame chain, so two allocations that go through the same runtime helper
// from different language functions stay apart. Live, not allocated: a free decrements the bucket
// that allocated the block, so what is printed is what the program still holds at exit.
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <dlfcn.h>
#include <execinfo.h>

#define PH (1u<<20)
#define SH (1u<<16)

static void *p_ptr[PH]; static void *p_site[PH]; static size_t p_size[PH];
// A BUCKET IS THE WHOLE 6-FRAME CHAIN, NOT ONE FRAME. Keyed on a single frame every allocation
// made through the same runtime helper collapsed into one bucket and the split named the first
// allocation's caller for all of them.
static unsigned long s_key[SH]; static unsigned long s_blocks[SH], s_bytes[SH];
static void *s_f[SH][6];
static int ready;
// backtrace() allocates on its first call (it loads the unwinder), so without this guard the shim
// recurses into itself and dies on the stack. An allocation made while we are inside backtrace is
// recorded with site 0, which the dump skips.
static __thread int in_bt;
static void *g_bt[6]; static int g_n;

static void* (*r_malloc)(size_t);
static void* (*r_calloc)(size_t, size_t);
static void* (*r_realloc)(void*, size_t);
static void  (*r_free)(void*);

static unsigned long ph(void *p){ return (unsigned long)(((unsigned long)p >> 4) * 2654435761u) & (PH-1); }
static unsigned long sh(void *a){ return (unsigned long)(((unsigned long)a >> 2) * 2654435761u) & (SH-1); }

static void *site_of(void){
  if (in_bt) return (void*)0;
  in_bt = 1; g_n = backtrace(g_bt, 6); in_bt = 0;
  return g_n > 3 ? g_bt[3] : (void*)0;
}
static unsigned long key_of(void){
  unsigned long k = 1469598103934665603ul;
  for (int t = 0; t < 6; t++) { k ^= (unsigned long)(t < g_n ? g_bt[t] : (void*)0); k *= 1099511628211ul; }
  return k;
}
static void note_site(unsigned long key, size_t n){
  unsigned long i = key & (SH-1), j = i;
  while (s_key[j] && s_key[j] != key) { j = (j+1) & (SH-1); if (j==i) return; }
  if (!s_key[j]) { s_key[j] = key; for (int t = 0; t < 6; t++) s_f[j][t] = t < g_n ? g_bt[t] : (void*)0; }
  s_blocks[j] += 1; s_bytes[j] += n;
}
static void rec(void *p, size_t n, void *site){
  if (!p || !site) return;
  unsigned long i = ph(p), j = i;
  unsigned long key = key_of();
  while (p_ptr[j] && p_ptr[j] != p) { j = (j+1) & (PH-1); if (j==i) return; }
  p_ptr[j] = p; p_site[j] = (void*)key; p_size[j] = n;
  note_site(key, n);
}
// ON FREE THE SITE'S LIVE COUNTS COME DOWN. Without this the table reports allocations, not live
// blocks, and the point of the row is which owner keeps what.
static void dec_site(unsigned long key, size_t n){
  unsigned long i = key & (SH-1), j = i;
  while (s_key[j]) { if (s_key[j]==key) { if (s_blocks[j]) s_blocks[j] -= 1; if (s_bytes[j] >= n) s_bytes[j] -= n; else s_bytes[j] = 0; return; } j = (j+1) & (SH-1); if (j==i) return; }
}
static void unrec(void *p){
  if (!p) return;
  unsigned long i = ph(p), j = i;
  while (p_ptr[j]) { if (p_ptr[j]==p) { dec_site((unsigned long)p_site[j], p_size[j]); p_ptr[j]=(void*)0; p_site[j]=0; p_size[j]=0; return; } j=(j+1)&(PH-1); if (j==i) return; }
}
static void init(void){
  if (ready) return;
  r_malloc = dlsym(RTLD_NEXT, "malloc"); r_calloc = dlsym(RTLD_NEXT, "calloc");
  r_realloc = dlsym(RTLD_NEXT, "realloc"); r_free = dlsym(RTLD_NEXT, "free");
  ready = 1;
}
void *malloc(size_t n){ if(!ready) init(); void *p = r_malloc(n); rec(p, n, site_of()); return p; }
void *calloc(size_t a, size_t b){ if(!ready) init(); void *p = r_calloc(a,b); rec(p, a*b, site_of()); return p; }
void *realloc(void *q, size_t n){ if(!ready) init(); unrec(q); void *p = r_realloc(q,n); rec(p, n, site_of()); return p; }
void free(void *p){ if(!ready) init(); unrec(p); r_free(p); }
__attribute__((destructor)) static void dump(void){
  for (unsigned long j = 0; j < SH; j++) if (s_key[j]) {
    fprintf(stderr, "OWNER");
    for (int t = 0; t < 6; t++) fprintf(stderr, " %p", s_f[j][t]);
    fprintf(stderr, " %lu %lu\n", s_blocks[j], s_bytes[j]);
  }
}
