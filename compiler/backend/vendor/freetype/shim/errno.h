#ifndef SHIM_ERRNO_H
#define SHIM_ERRNO_H
extern int* __errno(void);
#define errno (*__errno())
#endif
