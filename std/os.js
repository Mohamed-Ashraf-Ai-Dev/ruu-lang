// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// os: the process around the program: its arguments, its environment and its exit code.
//
// The registry owns the values (createRegistry({ args, env })), so tests can run a program
// with any arguments without touching `process`. The defaults are the command line after
// the program name and the process environment.

import { BadArg, safe, vec, int64, ok, err } from './values.js';
import { availableParallelism, cpus } from 'node:os';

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

  // The working directory: what a relative path resolves against. A program could not ask for it.
  // fs:: resolves against it and never said what it was, and the Android runtime chdir()s into the
  // app's files directory at startup, so the answer is not always where the program was started.
  reg.define('os::cwd', 0, safe(() => {
    const p = globalThis.process;
    if (!p || typeof p.cwd !== 'function') return err('os::no_cwd', 'this host has no working directory');
    try {
      return ok(p.cwd());
    } catch (e) {
      return err('os::no_cwd', `cannot read the working directory: ${e && e.message ? e.message : String(e)}`);
    }
  }));
  // The home directory, or none. The variables are read here and not through os::env, so a program
  // can find its own config without asking for the env capability; this one value is a path, and
  // it is the same three variables every platform uses (HOME, then USERPROFILE, then
  // HOMEDRIVE + HOMEPATH).
  reg.define('os::home_dir', 0, safe(() => {
    const e = (globalThis.process && globalThis.process.env) || {};
    if (e.HOME) return e.HOME;
    if (e.USERPROFILE) return e.USERPROFILE;
    return e.HOMEDRIVE && e.HOMEPATH ? `${e.HOMEDRIVE}${e.HOMEPATH}` : null;
  }));
  // The processors the machine reports. Not the share this process may use: a container's cpu limit
  // is invisible here. 1 where the host does not say, so a pool sized from this is never zero.
  reg.define('os::cpu_count', 0, safe(() => {
    try {
      if (typeof availableParallelism === 'function') return BigInt(availableParallelism());
      const c = cpus();
      return BigInt(Array.isArray(c) && c.length ? c.length : 1);
    } catch {
      return 1n;
    }
  }));
  // A clock that never goes backwards, in milliseconds from an arbitrary fixed point, so only
  // differences mean anything: the point is process start here and boot on the native builds.
  // time::now_millis is the wall clock and can jump; this one is for measuring an interval.
  reg.define('os::monotonic_ms', 0, safe(() => {
    const perf = globalThis.performance;
    return BigInt(Math.floor(perf && typeof perf.now === 'function' ? perf.now() : Date.now()));
  }));

  // Ends the program with this exit code (0 to 255) after the output written so far is out.
  // Not wrapped in safe(): the exit has to get past it.
  reg.define('os::exit', 1, (code) => {
    throw new ProgramExit(Number(int64(code, 'std::bad_arg', 'code')));
  });
}
