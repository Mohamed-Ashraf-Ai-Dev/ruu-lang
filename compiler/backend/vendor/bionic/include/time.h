#ifndef SHIM_TIME_H
#define SHIM_TIME_H
#include <stddef.h>
typedef long time_t;
typedef long clock_t;
/* bionic aarch64: 16 bytes, same as timeval. */
struct timespec { long tv_sec; long tv_nsec; };
_Static_assert(sizeof(struct timespec) == 16, "bionic aarch64 struct timespec is 16 bytes");
struct tm {
  int tm_sec;
  int tm_min;
  int tm_hour;
  int tm_mday;
  int tm_mon;
  int tm_year;
  int tm_wday;
  int tm_yday;
  int tm_isdst;
  long tm_gmtoff;
  const char* tm_zone;
};
time_t time(time_t*);
int nanosleep(const struct timespec*, struct timespec*);
int clock_gettime(int, struct timespec*);
#define CLOCK_REALTIME 0
#define CLOCK_MONOTONIC 1
struct tm* localtime(const time_t*);
struct tm* localtime_r(const time_t*, struct tm*);
struct tm* gmtime(const time_t*);
struct tm* gmtime_r(const time_t*, struct tm*);
time_t mktime(struct tm*);
double difftime(time_t, time_t);
#endif
