#ifndef SHIM_STDIO_H
#define SHIM_STDIO_H
/* bionic stdio, declared by hand (zig ships no android headers). */
#include <stddef.h>
#include <stdarg.h>
typedef struct __sFILE FILE;
extern FILE* stderr;
extern FILE* stdout;
extern FILE* stdin;
int fprintf(FILE*, const char*, ...);
int vfprintf(FILE*, const char*, va_list);
int snprintf(char*, size_t, const char*, ...);
int vsnprintf(char*, size_t, const char*, va_list);
int printf(const char*, ...);
int fputs(const char*, FILE*);
int fputc(int, FILE*);
int fflush(FILE*);
FILE* fopen(const char*, const char*);
int fclose(FILE*);
size_t fread(void*, size_t, size_t, FILE*);
size_t fwrite(const void*, size_t, size_t, FILE*);
int fseek(FILE*, long, int);
long ftell(FILE*);
int fileno(FILE*);
int remove(const char*);
int rename(const char*, const char*);
#define SEEK_SET 0
#define SEEK_CUR 1
#define SEEK_END 2
#define EOF (-1)
#define FILENAME_MAX 4096
#endif
