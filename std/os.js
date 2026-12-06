// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// os: the process around the program: its arguments, its environment and its exit code.
//
// The registry owns the values (createRegistry({ args, env })), so tests can run a program
// with any arguments without touching `process`. The defaults are the command line after
// the program name and the process environment.

import { BadArg, safe, vec, int64 } from './values.js';

// Thrown by os::exit. It is not a Trap and not a BadArg: nothing in the std layer may catch
// it and turn it into an Err, so it travels up to whoever started the program, which flushes
// its output and ends the process with `code`.
export class ProgramExit extends Error {
  constructor(code) {
    super(`exit ${code}`);
    this.code = code;
  }
}

// Sleep without a busy loop where the host has one. Atomics.wait on a throwaway buffer is the
// only synchronous sleep JavaScript offers; on the browser's main thread it throws, so the
// fallback spins on the clock and still returns when the time is up.
function sleepMillis(ms) {
  const shared = typeof SharedArrayBuffer === 'function' ? new SharedArrayBuffer(4) : null;
  if (shared && typeof Atomics === 'object' && typeof Atomics.wait === 'function') {
    try {
      Atomics.wait(new Int32Array(shared), 0, 0, ms);
      return;
    } catch (e) { /* the main thread of a browser: fall through to the clock */ }
  }
  const until = Date.now() + ms;
  while (Date.now() < until) { /* spin */ }
}

// The platform name, in the one spelling the whole library uses.
function platformName() {
  const p = globalThis.process;
  if (!p || typeof p.platform !== 'string') return 'browser';
  if (p.platform === 'darwin') return 'macos';
  if (p.platform === 'win32') return 'windows';
  if (p.platform === 'android') return 'android';
  return p.platform; // linux, freebsd, ...
}

export function register(reg) {
  // The arguments after the program name, each one a string. Program text only: `ruu run
  // prog.ruu -- a b` gives ["a", "b"].
  reg.define('os::args', 0, safe(() => {
    if (!reg.caps.includes('args')) throw new BadArg('os::denied', 'os::args needs the capability: run with --cap=args');
    return vec([...reg.args]);
  }));
  // The value of an environment variable, or none when it is not set. An empty variable is
  // set: it gives "".
  reg.define('os::env', 1, safe((name) => {
    if (!reg.caps.includes('env')) throw new BadArg('os::denied', 'os::env needs the capability: run with --cap=env');
    if (typeof name !== 'string') throw new BadArg('std::bad_arg', 'name must be a string');
    const v = reg.env(name);
    return v === undefined || v === null ? null : String(v);
  }));
  // Blocks for this many milliseconds. A negative or zero count returns at once, so a computed
  // delay can never trap. This is the one call every program needs sooner or later, and there
  // was no way to write it without a native.
  reg.define('os::sleep', 1, safe((millis) => {
    const ms = Number(int64(millis, 'std::bad_arg', 'millis'));
    if (ms <= 0) return undefined;
    sleepMillis(ms);
    return undefined;
  }));
  // The platform the program is running on: "linux", "macos", "windows", "android", "browser" or
  // "wasm". A program branches on this instead of on three different host checks.
  reg.define('os::platform', 0, safe(() => platformName()));

  // Ends the program with this exit code (0 to 255) after the output written so far is out.
  // Not wrapped in safe(): the exit has to get past it.
  reg.define('os::exit', 1, (code) => {
    throw new ProgramExit(Number(int64(code, 'std::bad_arg', 'code')));
  });
}
