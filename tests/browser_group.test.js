// The browser teardown helper, measured rather than asserted in prose.
//
// tests/browser_group.mjs exists because a headless Chrome is a process group, not one process: its
// zygote, GPU and renderer children outlive the browser and keep writing into --user-data-dir, and a
// removal that starts while they are writing fails with ENOTEMPTY (dispatch run 47934019420 lost
// tests/reactive_web.test.js that way after both subtests had passed).
//
// Nothing tested that claim, so the first two cases are a pair: the control kills only the browser and
// shows the writer still running and the removal unable to finish, and the second shows stopBrowser()
// killing the group so nothing is writing before the directory is touched. The last two are the guard
// rails: a child this helper did not spawn must never be group-killed, because a plain spawn() shares
// the test runner's process group and process.kill(-pid) there would kill the run itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnBrowser, stopBrowser, removeDir } from './browser_group.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A zombie answers kill(pid, 0), and an orphaned child can sit as a zombie where nothing reaps it, so
// a pid that still exists is not proof of a live writer. The state in /proc is: R or S still running,
// Z dead and waiting to be reaped, gone means gone.
function state(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0];
  } catch {
    return 'gone';
  }
}

function running(pid) {
  const s = state(pid);
  return s !== 'Z' && s !== 'gone';
}

async function gone(pid, ms = 5000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (!running(pid)) return true;
    await sleep(25);
  }
  return !running(pid);
}

// What the writer is doing, which is the thing that actually breaks a removal.
function files(prof) {
  try {
    return readdirSync(join(prof, 'Default')).length;
  } catch {
    return 0;
  }
}

async function stillWriting(prof, ms = 500) {
  const before = files(prof);
  await sleep(ms);
  return files(prof) > before;
}

async function readPid(path, ms = 5000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      const text = readFileSync(path, 'utf8').trim();
      if (text) return Number(text);
    }
    await sleep(20);
  }
  throw new Error(`no pid written to ${path}`);
}

// A fake browser with the shape of the real one: it starts a child that keeps recreating its own
// subdirectory and files inside the profile directory, which is what makes a removal fail with
// ENOTEMPTY rather than succeed; it records that child's pid where the test can read it; then it sits
// there like a browser waiting for work.
//
// The writer runs for ten minutes, not five seconds. With a five-second writer the group-kill case
// still passed with the kill removed, because the writer expired on its own inside the wait and the
// removal then succeeded: a negative control that passes both ways proves nothing. The waits below are
// all shorter than the writer's life, so only stopBrowser() can end it in time.
function fakeBrowser(work) {
  const writer = join(work, 'writer.mjs');
  writeFileSync(writer, [
    "import { writeFileSync, mkdirSync } from 'node:fs';",
    "import { join } from 'node:path';",
    'const dir = process.argv[2];',
    'const until = Date.now() + 600000;',
    'let i = 0;',
    'while (Date.now() < until) {',
    "  try { mkdirSync(join(dir, 'Default'), { recursive: true }); writeFileSync(join(dir, 'Default', 'w' + i), String(i++)); } catch {}",
    '}',
  ].join('\n'));
  const browser = join(work, 'browser.mjs');
  writeFileSync(browser, [
    "import { spawn } from 'node:child_process';",
    "import { writeFileSync } from 'node:fs';",
    'const [writer, prof, pidfile] = process.argv.slice(2);',
    "const kid = spawn(process.execPath, [writer, prof], { stdio: 'ignore' });",
    'writeFileSync(pidfile, String(kid.pid));',
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  return { writer, browser };
}

test('the control: killing only the browser leaves its writer running, and the removal then cannot finish', async () => {
  const work = mkdtempSync(join(tmpdir(), 'ruu-bg-ctl-'));
  let gpid = 0;
  try {
    const { writer, browser } = fakeBrowser(work);
    const prof = join(work, 'prof');
    mkdirSync(prof);
    const pidfile = join(work, 'grandchild.pid');
    const child = spawn(process.execPath, [browser, writer, prof, pidfile], { stdio: 'ignore' });
    gpid = await readPid(pidfile);
    assert.equal(running(gpid), true, 'the fake browser should have started its writer');

    child.kill('SIGKILL');
    await new Promise((r) => child.once('exit', r));
    assert.equal(running(gpid), true, 'the writer outlives a kill of its parent, which is the whole problem');
    assert.equal(await stillWriting(prof), true, 'and it is still creating files in the profile directory');

    await assert.rejects(
      () => removeDir(prof, { timeoutMs: 500, stepMs: 50 }),
      'removing a directory a live writer is still creating files in must fail, not spin',
    );
  } finally {
    if (gpid) { try { process.kill(gpid, 'SIGKILL'); } catch { /* already gone */ } }
    rmSync(work, { recursive: true, force: true });
  }
});

test('stopBrowser kills the process group, so the writer stops and the profile removes cleanly', async () => {
  const work = mkdtempSync(join(tmpdir(), 'ruu-bg-group-'));
  let gpid = 0;
  try {
    const { writer, browser } = fakeBrowser(work);
    const prof = join(work, 'prof');
    mkdirSync(prof);
    const pidfile = join(work, 'grandchild.pid');
    const child = spawnBrowser(process.execPath, [browser, writer, prof, pidfile], { stdio: 'ignore' });
    gpid = await readPid(pidfile);
    assert.equal(running(gpid), true, 'the fake browser should have started its writer');
    assert.equal(await stillWriting(prof), true, 'and the writer should be creating files');

    await stopBrowser(child);
    assert.equal(await gone(gpid, 2500), true, 'the writer must be stopped by stopBrowser, not left running');
    assert.equal(await stillWriting(prof), false, 'and nothing may still be writing into the profile directory');
    await removeDir(prof, { timeoutMs: 2000 });
    assert.equal(existsSync(prof), false, 'the profile directory should be gone');
  } finally {
    if (gpid) { try { process.kill(gpid, 'SIGKILL'); } catch { /* already gone */ } }
    rmSync(work, { recursive: true, force: true });
  }
});

test('stopBrowser never group-kills a child it did not spawn, because that group is the runner', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  await sleep(100);
  await stopBrowser(child);
  assert.notEqual(child.signalCode, null, 'a child stopBrowser did not spawn is killed directly');
  assert.equal(running(process.pid), true, 'and the runner is still here, which is the point of the fallback');
});

test('stopBrowser on a browser that already exited is a no-op', async () => {
  const child = spawnBrowser(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
  await new Promise((r) => child.once('exit', r));
  await stopBrowser(child);
  assert.equal(running(process.pid), true);
});
