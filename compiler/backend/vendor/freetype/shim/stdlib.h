#ifndef SHIM_STDLIB_H
#define SHIM_STDLIB_H
#include <stddef.h>
void* malloc(size_t);
void* calloc(size_t, size_t);
void* realloc(void*, size_t);
void free(void*);
int abs(int);
long labs(long);
long strtol(const char*, char**, int);
long atol(const char*);
int atoi(const char*);
double strtod(const char*, char**);
char* getenv(const char*);
void qsort(void*, size_t, size_t, int (*)(const void*, const void*));
void abort(void);
void exit(int);
#define EXIT_SUCCESS 0
#define EXIT_FAILURE 1
#endif
