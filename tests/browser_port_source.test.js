// TWO HARNESSES, ONE PORT SOURCE, AND A FIXTURE FOR EACH DIRECTION.
//
// tests/chrome_driver.mjs picked `9300 + Math.floor(Math.random() * 600)` and tests/web/cdp.mjs
// picked `9333 + Math.floor(Math.random() * 500)` as a default. Those ranges overlap over five
// hundred ports, so the two harnesses could collide with each other as well as with another job on
// the runner - and that is the defect that cost #436 a gate, where the browser could not be reached
// and the failure was reported as a failed canvas test. The wrong error is worse than the flake.
//
// Both now launch through launchChromeOnPort, which asks the OS for the port and learns it from
// Chrome's own "DevTools listening on" line. This file proves three things that a flake fix has to
// prove to be worth anything: that the old shape really collides, that the new shape cannot, and
// that a browser reporting a port nobody asked for is followed rather than overridden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChromeOnPort, ChromeLaunchError } from './_chrome_page.mjs';
import { withPage, chromeBin } from './chrome_driver.mjs';
import { launch as cdpLaunch } from './web/cdp.mjs';
import { spawnBrowser, groupAlive } from './browser_group.mjs';

const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const chrome = have('google-chrome', ['--version']);
const dir = mkdtempSync(join(tmpdir(), 'ruu-port-source-'));

// 1. THE OLD SHAPE COLLIDES. Not a description of the risk: the expression itself, drawn many
// times at once and each draw bound for real. A randomised range that never collides in a run would
// be no evidence, so the count is high enough that a collision is expected eleven times over.
test('the old shape hands two concurrent jobs the same port', async () => {
  const draws = 120;
  const oldShape = () => 9300 + Math.floor(Math.random() * 600); // chrome_driver.mjs:25, before this change
  const ports = Array.from({ length: draws }, oldShape);
  const servers = [];
  const collisions = [];
  for (const p of ports) {
    const s = createServer();
    const bound = await new Promise((res) => {
      s.once('error', () => res(false));
      s.listen(p, '127.0.0.1', () => res(true));
    });
    if (bound) servers.push(s); else collisions.push(p);
  }
  for (const s of servers) s.close();
  assert.ok(collisions.length >= 1,
    `${draws} concurrent draws from the old expression produced no collision (${ports.length} draws, ${new Set(ports).size} distinct) - the collision this test exists to show did not happen, so the run proves nothing`);
});

// And the two harnesses shared that space with each other, which is the part a single-file fix misses.
test('the two harnesses\' old ranges overlap, so they could collide with each other', () => {
  const driver = { lo: 9300, hi: 9300 + 599 };   // tests/chrome_driver.mjs:25, before this change
  const cdp = { lo: 9333, hi: 9333 + 499 };       // tests/web/cdp.mjs:10, before this change
  const shared = Math.min(driver.hi, cdp.hi) - Math.max(driver.lo, cdp.lo) + 1;
  assert.equal(shared, 500, `the two ranges share ${shared} ports, expected 500: a collision between the two harnesses was possible without any other job on the runner`);
});

// 2. THE NEW SHAPE CANNOT COLLIDE. Six browsers started at once, each port the OS's, each endpoint
// answering on the port that browser reported - not on a port this test chose.
test('six concurrent launches get six distinct ports and every endpoint answers on its own', { skip: !chrome && 'no chrome on this machine', timeout: 180000 }, async () => {
  const launched = await Promise.all(Array.from({ length: 6 }, () => launchChromeOnPort(['--headless=new', '--no-sandbox', '--disable-gpu', 'about:blank'], { bin: chromeBin })));
  try {
    const ports = launched.map((l) => l.port);
    assert.equal(new Set(ports).size, ports.length, `two of six concurrent launches got the same port: ${JSON.stringify(ports)}`);
    for (const l of launched) {
      assert.ok(Number.isInteger(l.port) && l.port > 0, `port was ${l.port}`);
      assert.ok(l.wsUrl.includes(`:${l.port}/`), `the reported url ${l.wsUrl} does not carry the port ${l.port}`);
      const res = await fetch(`http://127.0.0.1:${l.port}/json/version`);
      assert.equal(res.ok, true, `the endpoint on the OS-chosen port ${l.port} did not answer`);
    }
  } finally {
    for (const l of launched) { try { l.child.kill('SIGKILL'); } catch { /* already gone */ } }
  }
});

// 3. A BROWSER REPORTING A PORT NOBODY ASKED FOR IS FOLLOWED, NOT OVERRIDDEN. A fake browser prints
// a DevTools line naming a port this test never chose, and the launcher has to use that port: it is
// the only place the port can come from, which is what makes a guess impossible.
test('the port comes from the browser\'s own line, not from anything the caller asked for', async () => {
  const fake = join(dir, 'fake-chrome.sh');
  writeFileSync(fake, '#!/bin/sh\necho "DevTools listening on ws://127.0.0.1:45678/devtools/browser/fake" >&2\nsleep 5\n');
  chmodSync(fake, 0o755);
  const launched = await launchChromeOnPort([], { bin: fake, deadlineMs: 5000 });
  try {
    assert.equal(launched.port, 45678, `the launcher reported ${launched.port}; the browser's line said 45678`);
    assert.equal(launched.wsUrl, 'ws://127.0.0.1:45678/devtools/browser/fake');
  } finally {
    try { launched.child.kill('SIGKILL'); } catch { /* already gone */ }
  }
});

// 4. A LAUNCH THAT CANNOT HAPPEN NAMES ITSELF, FAST. Not a poll that runs out into a page error: the
// whole point of the shared launcher is that the instrument's failure is not reported in the
// program's vocabulary, and that it arrives in under a second rather than after a lane's patience.
test('a browser that cannot start is a named failure within a second, through both harnesses', { timeout: 60000 }, async () => {
  const started = Date.now();
  await assert.rejects(
    () => launchChromeOnPort([], { bin: '/nonexistent-chrome-for-the-port-fixture', deadlineMs: 20000 }),
    (err) => {
      assert.ok(err instanceof ChromeLaunchError, `expected ChromeLaunchError, got ${err?.name}: ${err?.message}`);
      assert.notEqual(err.name, 'AssertionError');
      assert.equal(err.outcome, 'chrome-launch-failed');
      assert.match(err.message, /nonexistent-chrome-for-the-port-fixture/, 'the failure has to name the binary it could not start');
      return true;
    },
  );
  const launchMs = Date.now() - started;
  assert.ok(launchMs < 5000, `the launch failure took ${launchMs} ms; a missing binary must not wait out a deadline`);

  // The same through tests/web/cdp.mjs, which is what the e2e harnesses call.
  await assert.rejects(
    () => cdpLaunch({ bin: '/nonexistent-chrome-for-the-port-fixture' }),
    (err) => {
      assert.ok(err instanceof ChromeLaunchError, `cdp.launch turned a launch failure into ${err?.name}: ${err?.message}`);
      return true;
    },
  );
});

// 5. THE HARNESS ITSELF, ON A REAL PAGE. withPage() is the six-file surface; it has to still work
// after the launch underneath it changed.
test('withPage still drives a real page through the OS-chosen port', { skip: !chrome && 'no chrome on this machine', timeout: 120000 }, async () => {
  const pageFile = join(dir, 'page.html');
  writeFileSync(pageFile, '<!doctype html><title>port-source</title><body><div id="out">ready</div></body>');
  let seen = null;
  await withPage('file://' + pageFile, async (page) => { seen = await page.ev('document.title + ":" + document.getElementById("out").textContent'); });
  assert.equal(seen, 'port-source:ready');
});

// 6. A LAUNCH THAT FAILS REAPS WHAT IT STARTED. The wait for the DevTools line happens before the
// caller's try/finally, so without this the browser a failed launch spawned would outlive the attempt
// and its temp profile would stay on the box: the runner's ledger reap kills the group at file exit,
// but nothing removes the directory, and a lane that runs browser suites accumulates one per failure.
// Both halves are measured here - the group is gone by the same probe the teardown uses, and the
// directory the launcher chose is gone - and the error is still the named one, not a teardown error.
test('a launch that fails reaps the browser it started and its temp profile', { timeout: 60000 }, async () => {
  const argFile = join(dir, 'failed-launch-args.txt');
  const pidFile = join(dir, 'failed-launch-pid.txt');
  const fake = join(dir, 'never-ready-chrome.sh');
  writeFileSync(fake, `#!/bin/sh\necho $$ > ${pidFile}\necho "$@" > ${argFile}\nsleep 30\n`);
  chmodSync(fake, 0o755);
  let err = null;
  const started = Date.now();
  try {
    // spawnBrowser, not the default spawn: this is the shape chrome_driver.mjs uses, detached, so the
    // browser is its own group and the reap has to reach the group rather than the one process.
    await launchChromeOnPort([], { bin: fake, deadlineMs: 1500, spawnFn: spawnBrowser });
  } catch (e) {
    err = e;
  }
  const ms = Date.now() - started;
  assert.ok(err instanceof ChromeLaunchError, `expected ChromeLaunchError, got ${err?.name}: ${err?.message}`);
  assert.equal(err.name, 'ChromeLaunchError', 'a teardown failure replaced the launch failure');
  assert.match(err.message, /no DevTools endpoint/, `the message does not name the wait that failed: ${err.message}`);
  assert.ok(ms < 20000, `the failed launch took ${ms} ms to settle and reap`);
  assert.ok(existsSync(argFile), 'the fake browser never ran, so nothing was spawned to reap');
  const profileDir = /--user-data-dir=(\S+)/.exec(readFileSync(argFile, 'utf8'))?.[1];
  assert.ok(profileDir, `the fake browser was not given a profile dir: ${readFileSync(argFile, 'utf8')}`);
  assert.equal(existsSync(profileDir), false, `the temp profile ${profileDir} of a failed launch was left behind`);
  const pid = Number(readFileSync(pidFile, 'utf8').trim());
  assert.ok(Number.isInteger(pid) && pid > 0, `the fake browser recorded no pid (${pid})`);
  assert.equal(groupAlive(pid), false, `the browser group ${pid} outlived the failed launch`);
});
