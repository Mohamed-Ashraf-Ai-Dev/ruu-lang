// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// ffi: calling into a shared library that is chosen while the program runs.
//
// The static path (extern "C" plus --link) is checked at build time: the compiler knows the
// signature of every symbol it calls, so it can convert every argument and refuse anything it
// cannot convert exactly. This file is the other path, where the library is not known until
// the program asks for it. dlopen gives a handle, dlsym gives an address, and the address is
// called through one of the two shapes below.
//
// Because nothing can check a symbol's real signature against the call, the program is
// responsible for calling it correctly: the wrong shape is undefined behaviour, not an error
// the language can catch. That is why it is a capability (`ffi`, the same one `extern "C"`
// needs) and why it exists only on the native targets, where dlopen does.
//
// This module is the interpreter's answer: there is no dlopen here, so every call refuses with
// ffi::unsupported_backend, the way sql:: does without an engine. The llvm backend implements
// them (docs/C_ABI.md, "step 2").

import { safe, err } from './values.js';

const REFUSED = 'ffi:: needs the llvm backend (dlopen is native there; the interpreter and the js backend cannot load a library)';

// name -> arity, so a wrong argument count is still a std::arity error here.
const ARITY = {
  'ffi::open': 1,
  'ffi::sym': 2,
  'ffi::close': 1,
  'ffi::call_i64': 2,
  'ffi::call_f64': 2,
};

export function register(reg) {
  for (const [name, arity] of Object.entries(ARITY)) {
    reg.define(name, arity, safe(() => err('ffi::unsupported_backend', REFUSED)));
  }
}

// The functions this module cannot serve on the interpreter or the js backend, and why. ONE
// place for the sentence: the run-time trap and the build refusal both read this list, so the
// two cannot drift apart.
export const UNAVAILABLE_REASON = "a shared library is loaded at run time, which only the native llvm targets can do";
export const UNAVAILABLE = ['ffi::open', 'ffi::sym', 'ffi::close', 'ffi::call_i64', 'ffi::call_f64'];
