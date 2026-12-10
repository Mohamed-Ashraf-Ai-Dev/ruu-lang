// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The exit path for the retention control. A program that returns from main runs the runtime's
// cleanup, so nothing is alive when the process ends and a retention control proves nothing. This
// asks the counter for its live count and then leaves through _exit(0), which skips every atexit
// handler and every destructor: whatever the runtime would have freed at exit is still outstanding
// when the process dies. The reference is weak so a program links whether or not the counter is
// loaded, and asks it only when it is.
#include <unistd.h>
void mtrack_now(void) __attribute__((weak));
void ruu_die(void) { if (mtrack_now) mtrack_now(); _exit(0); }

// A RULE THIS FILE LEARNED THE HARD WAY: any fixture whose only effect is an allocation must make the
// result observable, or the compiler is free to delete the work and the counter reads zero. The first
// version of ruu_leak_c dropped the pointer and a thousand calls produced LIVE total=0 allocs=0.
// THE CONTROL'S LEAK, and the point of it is that no compiler change can fix it: 64 bytes asked of the
// allocator directly, never freed. A control whose leak is a compiler bug stops controlling the day
// that bug is fixed, and then somebody has to notice and rewrite it.
// THE POINTER IS STORED IN A VOLATILE STATIC ON PURPOSE. With the pointer dropped, the compiler is
// allowed to delete a malloc whose result is never used - measured: a C program calling this in a loop
// a thousand times showed 0 allocations under the counter, so the control was measuring nothing. The
// store keeps the allocation in the generated code while still leaking it (the static holds only the
// last pointer, and nothing frees any of them).
#include <stdlib.h>
static void *volatile hold;
void ruu_leak_c(void) { void *p = malloc(64); if (p) { ((char *)p)[0] = 1; hold = p; } }
