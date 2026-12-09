// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Build modes for native artifacts: `ruu build --backend=llvm --mode=<mode> [--lto]`.
//
//   release   the default. Exactly what `ruu build` produced before modes existed:
//             -O1 runtime, PIE, full RELRO, non-executable stack, stack protector (strong) and
//             _FORTIFY_SOURCE=2 on the C runtime, symbols stripped.
//   debug     for finding bugs: -O0 -g, frame pointers kept, symbols NOT stripped. The
//             protections that do not hurt debugging (PIE, RELRO, noexecstack, stack
//             protector) stay on, so a debug binary behaves like the release one.
//   audit     debug plus undefined-behaviour checks in the C runtime that trap
//             (-fsanitize=undefined -fsanitize-trap=undefined) and a stack protector on every
//             function. For running a program under test, not for shipping. `ruu build`
//             also runs `ruu audit` first and refuses to build when it reports a warning or error.
//   hardened  release plus -fstack-protector-all, -fstack-clash-protection, zero-initialised
//             automatic variables, -fcf-protection=full where the target has it (x86),
//             and no build-id (the same source gives the same bytes).
//
// `--lto` adds link-time optimization (-flto) to the compile and link steps of any mode except
// debug. It is a size/speed option, not a security one.
//
// This file only chooses flags. The caller (compiler/backend/llvm.js) places them.

export const MODES = ['debug', 'release', 'audit', 'hardened'];

const BASE_CFLAGS = ['-fstack-protector-strong', '-D_FORTIFY_SOURCE=2'];
const BASE_LD = ['-Wl,-z,relro', '-Wl,-z,now', '-Wl,-z,noexecstack'];

export class ModeError extends Error {}

export function checkMode(mode, lto) {
  if (mode !== undefined && mode !== null && !MODES.includes(mode)) {
    throw new ModeError(`unknown --mode '${mode}'; known modes: ${MODES.join(', ')}`);
  }
  if (lto && mode === 'debug') throw new ModeError('--lto cannot be combined with --mode=debug: LTO rewrites code across files, which defeats debugging');
}

// arch: 'x86_64' | 'aarch64' | 'arm' | 'other'. Used only for -fcf-protection.
export function profile(mode = 'release', { lto = false, arch = 'x86_64', map = false } = {}) {
  checkMode(mode, lto);
  const p = {
    mode,
    lto,
    // Extra flags for compiling the generated program.ll and the C runtime.
    irFlags: ['-O2'],
    optFlag: '-O1',
    cflags: [...BASE_CFLAGS],
    ldflags: [...BASE_LD],
    strip: true,
    pie: ['-pie'],
  };
  if (mode === 'debug') {
    p.irFlags = ['-O0', '-g'];
    p.optFlag = '-O0';
    p.cflags.push('-g', '-fno-omit-frame-pointer');
    p.strip = false;
  } else if (mode === 'audit') {
    p.irFlags = ['-O0', '-g'];
    p.optFlag = '-O1';
    p.cflags = ['-fstack-protector-all', '-D_FORTIFY_SOURCE=2', '-g', '-fno-omit-frame-pointer', '-fsanitize=undefined', '-fsanitize-trap=undefined'];
    p.strip = false;
  } else if (mode === 'hardened') {
    p.cflags = ['-fstack-protector-all', '-D_FORTIFY_SOURCE=2', '-fstack-clash-protection', '-ftrivial-auto-var-init=zero'];
    if (arch === 'x86_64') { p.cflags.push('-fcf-protection=full'); p.irFlags.push('-fcf-protection=full'); }
    p.ldflags.push('-Wl,--build-id=none');
  }
  if (lto) {
    p.irFlags.push('-flto');
    p.cflags.push('-flto');
    p.ldflags.push('-flto');
  }
  // --map is for measurement builds: the symbol table stays so a block can be attributed to the
  // function that allocated it, and the linker writes the map beside the binary. Nothing shipped
  // uses it, so the cost of not stripping is paid only where it buys something.
  // --map is for measurement builds: the symbol table stays, so a block can be attributed to the
  // function that allocated it instead of to an address. Nothing shipped uses it, so the cost of not
  // stripping is paid only where it buys something. (zig's lld refuses -Map, so the map file itself
  // is not written; the symbol table is what the resolver needs.)
  if (map) p.strip = false;
  if (p.strip) p.ldflags.push('-Wl,--strip-all');
  return p;
}
