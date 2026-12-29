#ifndef SHIM_UTIME_H
#define SHIM_UTIME_H
#include <sys/time.h>
struct utimbuf { time_t actime; time_t modtime; };
_Static_assert(sizeof(struct utimbuf) == 16, "bionic aarch64 struct utimbuf is 16 bytes");
int utime(const char*, const struct utimbuf*);
#endif
