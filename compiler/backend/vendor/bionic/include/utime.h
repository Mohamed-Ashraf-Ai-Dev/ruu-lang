#ifndef SHIM_UTIME_H
#define SHIM_UTIME_H
#include <sys/time.h>
/* struct utimbuf is two time_t, and sys/time.h does not declare that type - it declares struct
   timeval and nothing named time_t. This header used to depend on the caller having reached
   <time.h> first, which held for the vendored libraries and for nobody else; a probe that compiles
   each header alone found it. A header that needs a type includes the header that declares it. */
#include <time.h>
struct utimbuf { time_t actime; time_t modtime; };
_Static_assert(sizeof(struct utimbuf) == 16, "bionic aarch64 struct utimbuf is 16 bytes");
int utime(const char*, const struct utimbuf*);
#endif
