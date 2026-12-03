#ifndef SHIM_STDIO_H
#define SHIM_STDIO_H
#include <stddef.h>
#include <stdarg.h>
typedef struct __shim_FILE FILE;
extern FILE* stderr;
extern FILE* stdout;
#define SEEK_SET 0
#define SEEK_CUR 1
#define SEEK_END 2
FILE* fopen(const char*, const char*);
int fclose(FILE*);
size_t fread(void*, size_t, size_t, FILE*);
size_t fwrite(const void*, size_t, size_t, FILE*);
int fseek(FILE*, long, int);
long ftell(FILE*);
int printf(const char*, ...);
int fprintf(FILE*, const char*, ...);
int vfprintf(FILE*, const char*, va_list);
int snprintf(char*, size_t, const char*, ...);
int vsnprintf(char*, size_t, const char*, va_list);
int fflush(FILE*);
int fputc(int, FILE*);
int putc(int, FILE*);
int puts(const char*);
#endif
