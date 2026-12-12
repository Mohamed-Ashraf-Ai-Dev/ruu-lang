#ifndef SHIM_INTTYPES_H
#define SHIM_INTTYPES_H
/* bionic's inttypes.h, in the part PCRE2 needs: the stdint types and the PRI/SCN macros for the
   8/16/32/64-bit ones. Android is LP64 (int64_t is long, int32_t is int), which is what these
   spell; zig's own inttypes.h is a wrapper that includes the libc's, and a freestanding Android
   build has no libc headers to include. */
#include <stdint.h>
#define PRId8 "d"
#define PRIi8 "i"
#define PRIu8 "u"
#define PRIx8 "x"
#define PRIX8 "X"
#define PRId16 "d"
#define PRIi16 "i"
#define PRIu16 "u"
#define PRIx16 "x"
#define PRIX16 "X"
#define PRId32 "d"
#define PRIi32 "i"
#define PRIu32 "u"
#define PRIx32 "x"
#define PRIX32 "X"
#define PRId64 "ld"
#define PRIi64 "li"
#define PRIu64 "lu"
#define PRIx64 "lx"
#define PRIX64 "lX"
#define PRIdPTR "ld"
#define PRIuPTR "lu"
#define PRIxPTR "lx"
#define SCNd32 "d"
#define SCNu32 "u"
#define SCNd64 "ld"
#define SCNu64 "lu"
#endif
