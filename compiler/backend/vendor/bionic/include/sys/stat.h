#ifndef SHIM_SYS_STAT_H
#define SHIM_SYS_STAT_H
#include <sys/types.h>
/* struct stat carries struct timespec (st_atim and friends), so this header has to bring that type
   in itself. It used to rely on the includer having reached <time.h> first, which held only for the
   order the vendored libraries happened to use; a probe that includes every header in the set
   alphabetically reaches sys/stat.h before time.h and dies on an incomplete type. A header that
   needs a type includes the header that declares it. */
#include <time.h>
/* bionic's struct stat (AOSP bionic/libc/include/sys/stat.h, __STAT64_BODY). The layout IS the ABI:
   the device's libc.so writes this struct into the caller's buffer, so a field at the wrong offset
   reads whatever happens to be there, and a struct smaller than the one the platform writes is a
   buffer overflow on every stat() and fstat() call. The two ABIs this project builds for lay it out
   differently, so both are declared here and each is pinned; any other ABI is a compile error rather
   than inheriting one of them by default.

   This file used to declare the aarch64 layout for every Android ABI. On x86_64 that made
   sizeof(struct stat) 128 where bionic writes 144, so each call overwrote 16 bytes past the object
   and st_mode read st_nlink: the sqlite open probe on the API 30 emulator created its db file and
   then died before its first print. The asserts below are per-ABI because a single set can only
   ever check one of them. */
#if defined(__x86_64__)
struct stat {
  /* __STAT64_BODY, __x86_64__: 144 bytes, st_nlink at 16, st_mode at 24, st_size at 48. */
  unsigned long long st_dev;
  unsigned long st_ino;
  unsigned long st_nlink;
  unsigned int st_mode;
  unsigned int st_uid;
  unsigned int st_gid;
  unsigned int __pad0;
  unsigned long long st_rdev;
  long long st_size;
  long st_blksize;
  long st_blocks;
  struct timespec st_atim;
  struct timespec st_mtim;
  struct timespec st_ctim;
  long __unused[3];
};
_Static_assert(sizeof(struct stat) == 144, "bionic x86_64 struct stat is 144 bytes");
_Static_assert(__builtin_offsetof(struct stat, st_nlink) == 16, "bionic x86_64 st_nlink is at offset 16");
_Static_assert(__builtin_offsetof(struct stat, st_mode) == 24, "bionic x86_64 st_mode is at offset 24");
#elif defined(__aarch64__)
struct stat {
  /* __STAT64_BODY, __aarch64__: 128 bytes, st_mode at 16, st_nlink at 20, st_size at 48. */
  dev_t st_dev;
  ino_t st_ino;
  mode_t st_mode;
  nlink_t st_nlink;
  uid_t st_uid;
  gid_t st_gid;
  dev_t st_rdev;
  unsigned long long __pad1;
  off_t st_size;
  int st_blksize;
  int __pad2;
  long long st_blocks;
  struct timespec st_atim;
  struct timespec st_mtim;
  struct timespec st_ctim;
  unsigned int __unused[2];
};
_Static_assert(sizeof(struct stat) == 128, "bionic aarch64 struct stat is 128 bytes");
_Static_assert(__builtin_offsetof(struct stat, st_mode) == 16, "bionic aarch64 st_mode is at offset 16");
_Static_assert(__builtin_offsetof(struct stat, st_nlink) == 20, "bionic aarch64 st_nlink is at offset 20");
#else
#error "no bionic struct stat layout for this ABI: read it from bionic's libc/include/sys/stat.h and add it here with its static asserts"
#endif
#define st_atime st_atim.tv_sec
#define st_mtime st_mtim.tv_sec
#define st_ctime st_ctim.tv_sec
int stat(const char*, struct stat*);
int fstat(int, struct stat*);
int lstat(const char*, struct stat*);
int mkdir(const char*, mode_t);
int chmod(const char*, mode_t);
int fchmod(int, mode_t);
mode_t umask(mode_t);
#define S_IFMT 0170000
#define S_IFDIR 0040000
#define S_IFREG 0100000
#define S_IFLNK 0120000
#define S_ISDIR(m) (((m) & S_IFMT) == S_IFDIR)
#define S_ISREG(m) (((m) & S_IFMT) == S_IFREG)
#define S_ISLNK(m) (((m) & S_IFMT) == S_IFLNK)
#define S_IRUSR 0400
#define S_IWUSR 0200
#define S_IXUSR 0100
#define S_IRWXU 0700
#define S_IRGRP 040
#define S_IWGRP 020
#define S_IXGRP 010
#define S_IRWXG 070
#define S_IROTH 04
#define S_IWOTH 02
#define S_IXOTH 01
#define S_IRWXO 07
/* The fields both ABIs agree on, and the reason the per-ABI asserts above exist: this shim once
   lacked __pad1 after st_rdev and made st_blksize a long, which put st_size at 40 instead of 48:
   sqlite's unix VFS read the pad bytes as the file size, got zero, and the next page read failed as
   SQLITE_CORRUPT 11 on a real device while the host build (real libc headers) was fine. */
_Static_assert(__builtin_offsetof(struct stat, st_size) == 48, "bionic st_size is at offset 48 on every ABI");
_Static_assert(__builtin_offsetof(struct stat, st_blksize) == 56, "bionic st_blksize is at offset 56 on every ABI");
_Static_assert(__builtin_offsetof(struct stat, st_blocks) == 64, "bionic st_blocks is at offset 64 on every ABI");
#endif
