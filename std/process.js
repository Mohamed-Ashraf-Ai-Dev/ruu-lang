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
// What is deliberately missing: no pipes (no way to read a child's output separately), no
// environment or working-directory arguments (the child gets this process's own), and no way
// to kill a child. Those need a handle type and an ownership story, and a half-built one would
// be worse than none.

import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process';
import { constants as osConstants } from 'node:os';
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

export function register(reg) {
  const needsCap = (what) => {
    if (!reg.caps.includes('spawn')) throw new BadArg('process::denied', `${what} needs the capability: run with --cap=spawn`);
  };

  // Runs the child to completion with this program's streams, and gives back its exit code.
  reg.define('process::run', 1, safe((argv) => {
    needsCap('process::run');
    const a = argvOf(argv);
    const r = nodeSpawnSync(a[0], a.slice(1), { stdio: 'inherit' });
    if (r.error) return startError(a[0], r.error);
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
