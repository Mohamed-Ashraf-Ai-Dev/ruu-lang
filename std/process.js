// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// process: the programs this program starts.
//
// Two calls, one capability behind both. `process::run` starts a child and waits for it, then
// hands back its exit code. `process::spawn` starts a child and hands back its pid without
// waiting. In both, the child inherits this program's stdin, stdout and stderr, so its output
// arrives in the same stream, in order, and there is no pipe to drain.
//
// A child is a whole program running with this process's own rights: whatever this process can
// read or write, the child can too. That is why starting one is a capability (`--cap=spawn`)
// and not something a library gets for free. What the child may do once it is running is the
// operating system's business, not the language's.
//
// Exit status: a normal exit gives 0 to 255. A child killed by a signal gives 128 plus the
// signal number, which is the shell's convention; the interpreter, the js backend and the llvm
// backend all report the same number.
//
// `process::run_output` (module `proc`) is the other shape: both streams captured and the exit code
// with them, for a program that wants to know what a child said rather than to show it. Its wait is
// a deadline that kills the child, because a timeout that leaves the child running is the hang it
// exists to prevent.
//
// What is deliberately missing: no environment or working-directory arguments (the child gets this
// process's own), and no way to kill a child this program did not start with a deadline. Those need
// a handle type and an ownership story, and a half-built one would be worse than none.

import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process';
import { constants as osConstants } from 'node:os';
import { accessSync, constants as fsConstants } from 'node:fs';
import { join as pathJoin } from 'node:path';
import { BadArg, safe, vecItems, ok, err } from './values.js';

// argv: a Vec<string> whose first element is the program to run. It is looked up on PATH when
// it has no slash, exactly as a shell would (execvp), so "sh" finds /bin/sh.
function argvOf(v) {
  const items = vecItems(v, 'std::bad_arg', 'argv');
  if (!items.length) throw new BadArg('std::bad_arg', 'argv must not be empty: argv[0] is the program to run');
  return items.map((x, i) => {
    if (typeof x !== 'string') throw new BadArg('std::bad_arg', `argv[${i}] must be a string`);
    if (x.includes('\0')) throw new BadArg('std::bad_arg', `argv[${i}] contains a NUL byte`);
    return x;
  });
}

// A child that could not be started is an Err, never a trap: a missing program is a fact the
// caller can handle. The code says which kind of failure it was.
function startError(prog, e) {
  const code = e && e.code;
  if (code === 'ENOENT') return err('process::not_found', `no such program: ${prog}`);
  if (code === 'EACCES' || code === 'EPERM') return err('process::denied', `not allowed to run ${prog} (${code})`);
  return err('process::failed', `cannot run ${prog}: ${code || (e && e.message) || 'unknown error'}`);
}

// 128 + the signal number, the shell's convention for "killed by a signal".
function signalStatus(name) {
  const n = osConstants.signals[name];
  return 128 + (typeof n === 'number' ? n : 0);
}


// Whether a program can be started, answered the same way on every backend: a name on no PATH
// directory is missing, a file that exists and cannot be executed is denied, and node's own
// EACCES-for-a-missing-name quirk is not allowed to decide which of those a program hears. A path
// with a slash is checked directly, because PATH is not consulted for it.
function probeProgram(prog) {
  const withSlash = prog.includes('/');
  const dirs = withSlash ? [''] : String(process.env.PATH || '').split(':').filter(Boolean);
  let sawFile = false;
  for (const d of dirs) {
    const full = withSlash ? prog : pathJoin(d, prog);
    try {
      accessSync(full, fsConstants.F_OK);
      sawFile = true;
      try { accessSync(full, fsConstants.X_OK); return 'ok'; } catch { /* exists, not executable */ }
    } catch { /* not here */ }
  }
  return sawFile ? 'denied' : 'missing';
}

export function register(reg) {
  const needsCap = (what) => {
    if (!reg.caps.includes('spawn')) throw new BadArg('process::denied', `${what} needs the capability: run with --cap=spawn`);
  };

  // Runs the child to completion with this program's streams, and gives back its exit code.
  // The capture behind proc::run_output: the exit code, both stream lengths and both streams, as
  // 8-byte little-endian words followed by the bytes (the native backends also put a length prefix
  // in front, which the runtime strips before the program sees it).
  // compiler/stdruu/proc.ruu unpacks it, so the packing is written once and read once.
  reg.define('process::_run_capture', 2, safe((argv, ms) => {
    needsCap('process::run_output');
    const items = argvOf(argv);
    if (typeof ms !== 'bigint') throw new BadArg('std::bad_arg', 'the wait must be a whole number of milliseconds');
    const wait = Number(ms);
    if (!Number.isInteger(wait) || wait < 1 || wait > 600000) throw new BadArg('std::bad_arg', 'the wait must be a whole number of milliseconds from 1 to 600000');
    const r = nodeSpawnSync(items[0], items.slice(1), { encoding: 'buffer', timeout: wait, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024 });
    if (r.error && r.error.code === 'ETIMEDOUT') return err('process::timeout', `the child did not finish within ${wait} ms and was killed`);
    if (r.error) {
      const p = probeProgram(items[0]);
      if (p === 'missing') return err('process::not_found', `no such program: ${items[0]}`);
      if (p === 'denied') return err('process::denied', `not allowed to run ${items[0]}`);
      return startError(items[0], r.error);
    }
    if (r.signal) { /* killed by a signal: 128 + n, the same number the other backends report */ }
    const code = r.status === null ? signalStatus(r.signal) : r.status;
    const out = Buffer.from(r.stdout ?? []), er = Buffer.from(r.stderr ?? []);
    const packed = Buffer.alloc(24 + out.length + er.length);
    packed.writeBigInt64LE(BigInt(code), 0);
    packed.writeBigInt64LE(BigInt(out.length), 8);
    packed.writeBigInt64LE(BigInt(er.length), 16);
    out.copy(packed, 24); er.copy(packed, 24 + out.length);
    return ok(new Uint8Array(packed));
  }));
  reg.define('process::run', 1, safe((argv) => {
    needsCap('process::run');
    const a = argvOf(argv);
    const r = nodeSpawnSync(a[0], a.slice(1), { stdio: 'inherit' });
    if (r.error) {
      const p = probeProgram(a[0]);
      if (p === 'missing') return err('process::not_found', `no such program: ${a[0]}`);
      if (p === 'denied') return err('process::denied', `not allowed to run ${a[0]}`);
      return startError(a[0], r.error);
    }
    if (r.signal) return ok(BigInt(signalStatus(r.signal)));
    return ok(BigInt(r.status === null ? 0 : r.status));
  }));

  // Starts the child and gives back its pid. The program does not wait for it: if the program
  // exits first the child keeps running on its own, which is what a shell's `&` does.
  reg.define('process::spawn', 1, safe((argv) => {
    needsCap('process::spawn');
    const a = argvOf(argv);
    const c = nodeSpawn(a[0], a.slice(1), { stdio: 'inherit' });
    // An ENOENT/EACCES start failure leaves the pid undefined and arrives as an error event;
    // report it here as an Err rather than letting it become an unhandled event later.
    if (c.pid === undefined) {
      c.on('error', () => {});
      return err('process::not_found', `no such program: ${a[0]}`);
    }
    c.on('error', () => {});
    // No handle keeps the parent alive for a child it does not wait for.
    c.unref();
    return ok(BigInt(c.pid));
  }));
}
