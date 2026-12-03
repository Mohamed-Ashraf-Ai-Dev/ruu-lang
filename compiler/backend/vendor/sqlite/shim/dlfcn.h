#ifndef SHIM_DLFCN_H
#define SHIM_DLFCN_H
void* dlopen(const char*, int);
int dlclose(void*);
void* dlsym(void*, const char*);
char* dlerror(void);
#define RTLD_NOW 2
#define RTLD_LAZY 1
#endif
