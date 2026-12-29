#ifndef SHIM_FCNTL_H
#define SHIM_FCNTL_H
/* bionic aarch64: off_t is 64-bit; struct flock follows asm-generic. */
typedef long long off64_t;
#ifndef _OFF_T_DECLARED
#define _OFF_T_DECLARED
typedef long long off_t;
#endif
struct flock { short l_type; short l_whence; off_t l_start; off_t l_len; int l_pid; };
/* asm-generic layout, which bionic follows: the two shorts are followed by four bytes of padding,
   so the 64-bit offsets start at 8. */
_Static_assert(__builtin_offsetof(struct flock, l_start) == 8, "bionic aarch64 flock l_start offset");
_Static_assert(__builtin_offsetof(struct flock, l_len) == 16, "bionic aarch64 flock l_len offset");
_Static_assert(sizeof(struct flock) == 32, "bionic aarch64 struct flock is 32 bytes");
struct flock64 { short l_type; short l_whence; off_t l_start; off_t l_len; int l_pid; };
int open(const char*, int, ...);
int fcntl(int, int, ...);
#define O_RDONLY 0
#define O_WRONLY 1
#define O_RDWR 2
#define O_ACCMODE 3
#define O_CREAT 0100
#define O_EXCL 0200
#define O_NOCTTY 0400
#define O_TRUNC 01000
#define O_APPEND 02000
#define O_NONBLOCK 04000
#define O_DSYNC 010000
#define O_DIRECT 040000
#define O_LARGEFILE 0100000
#define O_NOFOLLOW 0400000
#define O_CLOEXEC 02000000
#define O_SYNC 04010000
#define F_DUPFD 0
#define F_GETFD 1
#define F_SETFD 2
#define F_GETFL 3
#define F_SETFL 4
#define F_GETLK 5
#define F_SETLK 6
#define F_SETLKW 7
#define F_GETOWN 9
#define F_SETOWN 8
#define F_RDLCK 0
#define F_WRLCK 1
#define F_UNLCK 2
#define FD_CLOEXEC 1
#endif
