// Probe for ruu_rt_str_dup, the string copy primitive.
//
// It links the same runtime object a Ruu program links (ruu_rt.o out of the compiler's runtime
// cache), so it exercises the exact bytes the compiler emits, not a reimplementation.
//
//   zig cc -O1 str_dup_probe.c <cache>/ruu_rt.o -o probe
//   LD_PRELOAD=/tmp/owned/mtrack_live.so ./probe     # LIVE line: sizes and totals
//   MALLOC_CHECK_=3 MALLOC_PERTURB_=165 ./probe      # double free and use after free
//
// What it establishes, and what it does not:
//   - the copy is a distinct block, holds the same bytes and the same NUL, and has the same length
//   - each copy is exactly strlen+1 bytes: two copies of "abcde" are 12 bytes live, 6 each, with no
//     header in front of the characters (the same shape ruu_rt_alloc's other callers have)
//   - freeing the copies and the source leaves only the runtime's own 4096-byte buffer live, so the
//     primitive leaks nothing when its owner frees it
// It does NOT show that a tuple frees it: no tuple free exists yet for a tuple literal (see
// todo-01M9BWTJ31E727ZK1ZA2QXHJNK), so this probe proves the copy and the absence of a double free,
// and nothing about a free path.
//
// The stubs are the symbols a Ruu program itself provides or that the image path needs; the probe
// is not a program, so it supplies them.
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

extern char* ruu_rt_str_dup(const char*);
const char* ruu_fs_root_default = "";
void stbi_image_free(void* p) { (void)p; }
void* stbi_load_from_memory(const void* a, int b, int* c, int* d, int e) {
  (void)a; (void)b; (void)c; (void)d; (void)e; return 0;
}

int main(int argc, char** argv) {
  // argv[1] == "keep" leaves both copies alive so the live-block counter can report their sizes.
  int keep = argc > 1 && strcmp(argv[1], "keep") == 0;
  char* src = (char*)malloc(6);
  memcpy(src, "abcde", 6);
  char* a = ruu_rt_str_dup(src);
  char* b = ruu_rt_str_dup(a);
  int distinct = (a != src) && (b != a);
  int bytes = strcmp(src, a) == 0 && strcmp(a, b) == 0;
  int nul = a[5] == 0 && b[5] == 0;
  size_t len = strlen(a);
  printf("distinct=%d bytes_equal=%d nul_terminated=%d len=%zu\n", distinct, bytes, nul, len);
  if (!keep) { free(a); free(b); }
  free(src);
  printf("%s\n", keep ? "two copies left alive, source freed" : "all three freed");
  // THE FOUR FIELDS ARE THE ANSWER AND THE LAST LINE WAS PROSE. The line above says what was left
  // alive, which is context; a reader who takes the bottom line took a sentence. The same four
  // fields are printed again here, after everything else, so the last line is the measurement.
  printf("SUMMARY distinct=%d bytes_equal=%d nul_terminated=%d len=%zu keep=%d\n", distinct, bytes, nul, len, keep);
  return (distinct && bytes && nul) ? 0 : 1;
}
