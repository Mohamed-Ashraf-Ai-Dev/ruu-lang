#ifndef SHIM_UNISTD_H
#define SHIM_UNISTD_H
#include <stddef.h>
#ifndef _OFF_T_DECLARED
#define _OFF_T_DECLARED
typedef long long off_t;
#endif
typedef long ssize_t;
typedef int pid_t;
typedef unsigned int uid_t;
typedef unsigned int gid_t;
int close(int);
ssize_t read(int, void*, size_t);
ssize_t write(int, const void*, size_t);
ssize_t pread(int, void*, size_t, off_t);
ssize_t pwrite(int, const void*, size_t, off_t);
off_t lseek(int, off_t, int);
int fsync(int);
int fdatasync(int);
int ftruncate(int, off_t);
int unlink(const char*);
int rmdir(const char*);
int access(const char*, int);
int link(const char*, const char*);
int symlink(const char*, const char*);
ssize_t readlink(const char*, char*, size_t);
char* getcwd(char*, size_t);
unsigned int sleep(unsigned int);
int usleep(unsigned long);
pid_t getpid(void);
uid_t getuid(void);
uid_t geteuid(void);
gid_t getgid(void);
int gethostname(char*, size_t);
int chown(const char*, uid_t, gid_t);
int fchown(int, uid_t, gid_t);
int dup(int);
int dup2(int, int);
int pipe(int*);
long sysconf(int);
int getpagesize(void);
#define SEEK_SET 0
#define SEEK_CUR 1
#define SEEK_END 2
#define F_OK 0
#define X_OK 1
#define W_OK 2
#define R_OK 4
#define _SC_PAGESIZE 0x27
#define _SC_PAGE_SIZE _SC_PAGESIZE
#endif
