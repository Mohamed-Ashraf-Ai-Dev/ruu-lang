#ifndef SHIM_SETJMP_H
#define SHIM_SETJMP_H
typedef unsigned long jmp_buf[32];
int setjmp(jmp_buf);
void longjmp(jmp_buf, int);
#endif
