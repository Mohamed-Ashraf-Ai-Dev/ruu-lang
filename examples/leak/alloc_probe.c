// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The no-op phase probe the leak fixtures declare as extern "C" fn ruu_probe_phase(phase: int64).
// It allocates nothing and frees nothing, so it cannot move the block count it sits inside: the
// fixtures use it to mark a phase boundary, and the measurement stays theirs. An independent shim
// written by the testing lane gives the same counts as this one, which is a cross-check nobody had
// to arrange.
#include <stdint.h>
void ruu_probe_phase(int64_t phase) { (void)phase; }
