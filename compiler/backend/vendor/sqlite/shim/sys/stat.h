#ifndef SHIM_SYS_STAT_H
#define SHIM_SYS_STAT_H
#include <sys/types.h>
/* bionic aarch64 struct stat (AOSP bionic/libc/include/sys/stat.h): the layout below
   matches what the device's libc.so writes into the buffer. */
struct stat {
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
/* The layout above is the ABI: bionic's libc.so writes this struct into the caller's buffer, so a
   field at the wrong offset reads whatever happens to be there. This shim once lacked __pad1 after
   st_rdev and made st_blksize a long, which put st_size at 40 instead of 48: sqlite's unix VFS read
   the pad bytes as the file size, got zero, and the next page read failed as SQLITE_CORRUPT 11 on a
   real device while the host build (real libc headers) was fine. These asserts make the build fail
   instead of shipping that. */
_Static_assert(__builtin_offsetof(struct stat, st_size) == 48, "bionic aarch64 st_size is at offset 48");
_Static_assert(__builtin_offsetof(struct stat, st_blocks) == 64, "bionic aarch64 st_blocks is at offset 64");
_Static_assert(sizeof(struct stat) == 128, "bionic aarch64 struct stat is 128 bytes");
#endif
