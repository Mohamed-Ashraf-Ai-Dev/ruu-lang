// Teardown for the tests that drive a real browser. Not a test file.
//
// A headless Chrome is a process group, not one process: its zygote, GPU and renderer children
// inherit the group, and they outlive the browser process and keep writing into --user-data-dir.
// Killing only the browser and then removing the profile races those writers, which is how
// dispatch run 47934019420 lost tests/reactive_web.test.js with
//   ENOTEMPTY: directory not empty, rmdir '/tmp/ruu-reactive-web-m5nZrM/profile-wasm/Default'
// after both subtests had passed. Retries do not fix that; the writer has to be gone first.
//
// So: launch through spawnBrowser(), which spawns detached and marks the child, and tear down with
// stopBrowser(), which kills the whole group and waits for the group to be EMPTY. removeDir() is a
// bounded wait, not a retry count, so a slow flush is tolerated and a live writer still fails
// loudly instead of hanging the hook.
//
// THE GROUP WE SIGNAL IS THE GROUP WE CREATED, AND NOTHING ELSE. spawnBrowser() spawns detached, so
// the child is a group leader and -pid is a group this module made. A child that was NOT spawned
// here shares the caller's group - under tests/run-tests.mjs that group is the test FILE's, so
// process.kill(-pid) on it would kill the file mid-test. The GROUP symbol is the guard: stopBrowser
// signals a group only for a child carrying it, falls back to signalling the process itself on
// ESRCH (the leader may have exited while its children live on), and never signals an unowned group.
//
// WHY THE WAIT IS ON THE GROUP AND NOT ON THE BROWSER: run 50058120237 lost lane 0 of 4 to a Chrome
// that took 13.56 s to answer /json, and the same lane lost tests/gl_wasm.test.js to "webgl2:denied"
// on a box that main's own push run served green in 99.3 s. Both are what a loaded runner looks like
// from inside a test, and leftover browser processes from the previous file are what loads it. A
// teardown that signals the right group and returns before the group is gone still bleeds into the
// next file, so stopBrowser() waits for emptiness and says so by name when it cannot get there.
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GROUP = Symbol('ruu.browserGroup');

// True while a RUNNING process is still in the group. A zombie answers kill(-pgid, 0) too, and a
// container's PID 1 does not always reap promptly, so the signal probe alone reports a group as
// alive forever and a bounded wait would fail on a teardown that worked. Read /proc where it exists
// and ignore zombies; fall back to the signal probe on a platform without it.
export function groupAlive(pgid) {
  try {
    let sawProc = false;
    for (const entry of readdirSync('/proc')) {
      if (!/^[0-9]+$/.test(entry)) continue;
      let stat;
      try { stat = readFileSync(`/proc/${entry}/stat`, 'utf8'); } catch { continue; }
      const close = stat.lastIndexOf(')');
      if (close < 0) continue;
      sawProc = true;
      const f = stat.slice(close + 2).split(' ');
      if (f[0] === 'Z' || f[0] === 'X') continue;
      if (Number(f[2]) === pgid) return true;
    }
    if (sawProc) return false;
  } catch { /* no /proc on this platform */ }
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

export class TeardownError extends Error {}

export function spawnBrowser(bin, args, opts = {}) {
  const child = spawn(bin, args, { ...opts, detached: true });
  child[GROUP] = true;
  // A file that dies without reaching its own finally hook - the ceiling in tests/run-tests.mjs, an
  // OOM kill, a crash - cannot reap what it started, and its group is NOT the group the lane kills.
  // Record the pgid so the runner can reap it by name instead of leaving it to hold the next file's
  // box down. The runner sets this path per file and reads it after the child exits.
  const ledger = process.env.RUU_BROWSER_GROUPS;
  if (ledger && child.pid) {
    try { appendFileSync(ledger, `${child.pid}\n`); } catch { /* the runner's ledger is best effort */ }
  }
  return child;
}

export async function stopBrowser(child, { timeoutMs = 10000, stepMs = 50 } = {}) {
  if (!child) return;
  const pgid = child.pid;
  const owned = child[GROUP] === true;
  // Signal first even if the browser process has already exited: a browser that crashed on its own
  // leaves its children in the group, and those are the writers that break the next removeDir().
  if (owned) {
    try { process.kill(-pgid, 'SIGKILL'); } catch (e) { if (e.code === 'ESRCH') { try { child.kill('SIGKILL'); } catch { /* already gone */ } } }
  } else {
    // Not a group leader we created: signal the process, never the group it shares with the runner.
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const alive = owned ? groupAlive(pgid) : (child.exitCode === null && child.signalCode === null);
    if (!alive) return;
    if (Date.now() >= deadline) {
      throw new TeardownError(
        `the browser ${owned ? 'group ' + pgid : 'process ' + pgid} was still alive ${timeoutMs} ms after SIGKILL; ` +
        `a leftover browser keeps writing into its profile and loads the next file, so this is a failure and not a warning`,
      );
    }
    await sleep(stepMs);
  }
}

export async function removeDir(dir, { timeoutMs = 10000, stepMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (e) {
      if (e.code !== 'ENOTEMPTY' && e.code !== 'EBUSY' && e.code !== 'EPERM') throw e;
      if (Date.now() >= deadline) throw e;
      await sleep(stepMs);
    }
  }
}
