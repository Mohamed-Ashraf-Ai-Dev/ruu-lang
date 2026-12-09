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
// stopBrowser(), which kills the whole group and waits for the browser to exit. removeDir() is a
// bounded wait, not a retry count, so a slow flush is tolerated and a live writer still fails
// loudly instead of hanging the hook.
//
// stopBrowser() only signals the group for children spawnBrowser() created. A plain spawn() child
// shares the test runner's group, and process.kill(-pid) on it would kill the run itself.
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GROUP = Symbol('ruu.browserGroup');

export function spawnBrowser(bin, args, opts = {}) {
  const child = spawn(bin, args, { ...opts, detached: true });
  child[GROUP] = true;
  return child;
}

export async function stopBrowser(child, { timeoutMs = 10000 } = {}) {
  if (!child) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise((r) => child.once('exit', r));
  let killedGroup = false;
  if (child[GROUP]) {
    try { process.kill(-child.pid, 'SIGKILL'); killedGroup = true; } catch { /* not a group leader any more */ }
  }
  if (!killedGroup) try { child.kill('SIGKILL'); } catch { /* already gone */ }
  // The timeout is cleared rather than left to expire: a 10 s timer that has already been raced past
  // still holds the process open, and measured before this change a test file that closed one browser
  // sat 10.7 s after its last assertion. That is dead time in every file that drives a browser.
  let timer;
  try {
    await Promise.race([gone, new Promise((r) => { timer = setTimeout(r, timeoutMs); })]);
  } finally {
    clearTimeout(timer);
  }
}

export async function removeDir(dir, { timeoutMs = 10000, stepMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { rmSync(dir, { recursive: true, force: true }); return; }
    catch (e) {
      if (e.code !== 'ENOTEMPTY' && e.code !== 'EBUSY' && e.code !== 'EPERM') throw e;
      if (Date.now() >= deadline) throw e;
      await sleep(stepMs);
    }
  }
}
