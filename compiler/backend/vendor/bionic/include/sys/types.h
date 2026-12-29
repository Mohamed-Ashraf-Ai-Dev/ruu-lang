#ifndef SHIM_SYS_TYPES_H
#define SHIM_SYS_TYPES_H
#include <stddef.h>
#ifndef _OFF_T_DECLARED
#define _OFF_T_DECLARED
typedef long long off_t;
#endif
typedef long ssize_t;
typedef int pid_t;
typedef unsigned int uid_t;
typedef unsigned int gid_t;
typedef unsigned int mode_t;
typedef unsigned long long dev_t;
typedef unsigned long long ino_t;
typedef unsigned int nlink_t;
typedef long blksize_t;
typedef long long blkcnt_t;
typedef long time_t;
#endif
