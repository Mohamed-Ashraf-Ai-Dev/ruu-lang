#ifndef SHIM_SYS_FILE_H
#define SHIM_SYS_FILE_H
int flock(int, int);
#define LOCK_SH 1
#define LOCK_EX 2
#define LOCK_NB 4
#define LOCK_UN 8
#endif
