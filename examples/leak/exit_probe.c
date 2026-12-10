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
