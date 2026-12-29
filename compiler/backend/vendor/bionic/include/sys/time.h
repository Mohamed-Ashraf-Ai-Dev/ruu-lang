#ifndef SHIM_SYS_TIME_H
#define SHIM_SYS_TIME_H
/* bionic aarch64: both fields are 64-bit, so the struct is 16 bytes. Pinned like struct stat. */
struct timeval { long tv_sec; long tv_usec; };
_Static_assert(sizeof(struct timeval) == 16, "bionic aarch64 struct timeval is 16 bytes");
struct timezone { int tz_minuteswest; int tz_dsttime; };
int gettimeofday(struct timeval*, struct timezone*);
int utimes(const char*, const struct timeval*);
#endif
