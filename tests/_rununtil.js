// runUntil: run a program that is meant to stay up (an app loop) until it has printed what the
// test needs, then kill it.
//
// What it resolves on: `done(stdout)` returning true, checked on every stdout chunk. It never
// waits on a clock for the program to be ready, so a slow or busy machine only makes it take longer.
// What the cap is for: capMs (default 300 s) exists only to end a program that has really stalled.
// A cap hit is a RED, never a skip: callers must fail on reason 'cap'. Reasons: 'done', 'exit'
// (the program ended before done was true) and 'cap'.
// Returns { stdout, stderr, elapsedMs, reason }. Print elapsedMs from the test so a slow run is
// visible before it becomes a flake.
import { spawn } from 'node:child_process';

export function runUntil(cmd, args, { env = process.env, done, capMs = 300000 }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', over = false;
    const finish = (reason) => {
      if (over) return;
      over = true;
      clearTimeout(cap);
      p.kill('SIGKILL');
      resolve({ stdout: out, stderr: err, elapsedMs: Date.now() - t0, reason });
    };
    const cap = setTimeout(() => finish('cap'), capMs);
    p.stdout.on('data', (d) => { out += d; if (done(out)) finish('done'); });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', () => finish('exit'));
    p.on('error', (e) => { err += String(e); finish('exit'); });
  });
}

// waitFor: poll `cond()` (sync or async) until it is truthy or capMs passes. Returns the elapsed ms,
// and throws on the cap, so a stall is a RED with `what` named, never a skip. Use it in place of a
// fixed sleep that stands for "give the other side time to be ready".
export async function waitFor(cond, { what = 'condition', capMs = 120000, everyMs = 25 } = {}) {
  const t0 = Date.now();
  for (;;) {
    let v;
    try { v = await cond(); } catch { v = false; }
    if (v) return Date.now() - t0;
    if (Date.now() - t0 > capMs) throw new Error(`timed out after ${capMs} ms waiting for ${what}`);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

// readyOnStdout: resolves when the child prints a line `ready`, rejects on exit or the cap.
export function readyOnStdout(child, { capMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    let o = '';
    const cap = setTimeout(() => reject(new Error(`no ready line from the helper in ${capMs} ms`)), capMs);
    child.stdout.on('data', (d) => { o += d; if (/^ready$/m.test(o)) { clearTimeout(cap); resolve(); } });
    child.on('exit', () => { clearTimeout(cap); reject(new Error('helper exited before ready')); });
  });
}
