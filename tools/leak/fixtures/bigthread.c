#include <pthread.h>
#include <stdio.h>
#include <stdint.h>
#define BIG ((size_t)1 << 30)
static int work(int argc, char** argv) { printf("hello\n"); return 0; }
struct b { int (*fn)(int,char**); int argc; char** argv; int rc; };
static void* thr(void* q) { struct b* p = (struct b*)q; p->rc = p->fn(p->argc, p->argv); return 0; }
int main(int argc, char** argv) {
  struct b s; s.fn = work; s.argc = argc; s.argv = argv; s.rc = 0;
  pthread_attr_t a; pthread_t t;
  if (pthread_attr_init(&a) == 0 && pthread_attr_setstacksize(&a, BIG) == 0 &&
      pthread_create(&t, &a, thr, &s) == 0) { pthread_join(t, 0); return s.rc; }
  printf("fallback\n"); return work(argc, argv);
}
