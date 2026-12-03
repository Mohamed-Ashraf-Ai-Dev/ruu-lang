#ifndef SHIM_UTIME_H
#define SHIM_UTIME_H
#include <sys/time.h>
struct utimbuf { time_t actime; time_t modtime; };
int utime(const char*, const struct utimbuf*);
#endif
