// RATIO-INDEPENDENT: it launches a browser to prove the LAUNCH ceiling and the launch retry; the page it loads is a static ready marker with no canvas and no pixels, so a device pixel ratio changes nothing it asserts.
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// THE CEILING AND THE RETRY, PROVED BY MAKING THE LAUNCH SLOW INSTEAD OF BY RE-RUNNING UNTIL GREEN.
//
// A fixed 15 s wait on a cold Chrome has now red a required context twice - run 50882534590 on 21 Dec
// and run 51497451216 on 24 Dec - and the second one failed all twelve subtests of tests/gl.test.js
// in their before hook and then held the lane to its 1800 s ceiling. A re-run makes that green and
// proves nothing. So every test here WRAPS google-chrome in a script that is slow, or that fails, and
// asserts what the launcher does about it. The real binary is never modified and the wrapper is a
// directory on PATH for the length of one test.
//
// RED BEFORE, on the tree that had the 15 s wait: the first test below failed with the exact sentence
// "chrome printed no DevTools endpoint within 15s (exit null)" and the other three failed because the
// launcher had no attempt count, no ceiling parameter and no named launch outcome.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dumpPageWhenReady } from './_chrome_page.mjs';

const realChrome = ['google-chrome', 'chromium', 'chromium-browser'].find((b) => spawnSync('which', [b]).status === 0);
const realPath = realChrome ? spawnSync('which', [realChrome], { encoding: 'utf8' }).stdout.trim() : null;

function pageIn(dir) {
  const p = join(dir, 'page.html');
  writeFileSync(p, '<!doctype html><html><body><pre id="out">hello</pre>' +
    '<script>document.body.dataset.ready = "1";</script></body></html>');
  return pathToFileURL(p).href;
}

// A `google-chrome` on PATH that does what the test needs before handing over to the real browser.
// `script` runs first; `exec` follows unless the script exits, which is how the failing case works.
function withWrapper(script) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-launch-fixture-'));
  const bin = join(dir, 'google-chrome');
  writeFileSync(bin, `#!/bin/sh\n${script}\nexec "${realPath}" "$@"\n`);
  chmodSync(bin, 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${dir}:${before}`;
  return { dir, restore: () => { process.env.PATH = before; } };
}

test('a cold start that takes 16 s, past the old 15 s ceiling, still loads the page', async (t) => {
  if (!realChrome) return t.skip('no chrome on this box');
  const w = withWrapper('sleep 16');
  try {
    const r = await dumpPageWhenReady(pageIn(w.dir), { deadlineMs: 30000 });
    assert.equal(r.launchFailed, false, `the launch failed: ${r.error}`);
    assert.equal(r.ready, true,
      `the page never became ready after a 16 s launch: ${JSON.stringify({ error: r.error, elapsedMs: r.elapsedMs })}`);
    assert.equal(r.launchAttempts, 1, 'a launch inside the ceiling must not need the retry');
  } finally { w.restore(); }
});

test('a launch that fails is retried, the second attempt starts the browser, and the attempt count is printed', async (t) => {
  if (!realChrome) return t.skip('no chrome on this box');
  const marker = join(mkdtempSync(join(tmpdir(), 'ruu-launch-marker-')), 'first-spawn-done');
  // THE FIRST ATTEMPT FAILS BY EXIT, NOT BY RUNNING OUT OF TIME, and that is what makes this test
  // load-insensitive. A first attempt that is slow only forces the retry if the ceiling is small, and
  // a small ceiling is a bet on the box being idle - which is the defect this whole change exists to
  // remove, one layer in. A browser that exits immediately on a bad flag or a locked profile is a
  // real launch failure the launcher retries, it happens in milliseconds whatever the load, and the
  // second attempt then gets the ordinary ceiling and a real cold start.
  const w = withWrapper(`if [ ! -f "${marker}" ]; then : > "${marker}"; exit 9; fi`);
  const printed = [];
  const realError = console.error;
  console.error = (...a) => { printed.push(a.join(' ')); };
  try {
    const r = await dumpPageWhenReady(pageIn(w.dir), { deadlineMs: 30000 });
    assert.equal(r.launchFailed, false, `the launch failed: ${r.error}`);
    assert.equal(r.ready, true, `the page never became ready: ${JSON.stringify({ error: r.error })}`);
    assert.equal(r.launchAttempts, 2, 'the second attempt should be the one that started the browser');
    assert.ok(printed.some((l) => /chrome launch: attempt 2 of 2/.test(l)),
      `the retry count was not printed; stderr was ${JSON.stringify(printed)}`);
    assert.ok(printed.some((l) => /exited-before-endpoint/.test(l)),
      `the printed line should say how the first attempt failed; stderr was ${JSON.stringify(printed)}`);
  } finally { console.error = realError; w.restore(); }
});

test('a browser that starts and stays silent is named no-endpoint, not a page failure', async (t) => {
  if (!realChrome) return t.skip('no chrome on this box');
  // The shape run 51497451216 reported as "(exit null)": spawned, alive, never printed an endpoint.
  const w = withWrapper('sleep 20');
  try {
    const r = await dumpPageWhenReady(pageIn(w.dir), { launchCeilingMs: 1500, launchAttempts: 2, deadlineMs: 5000 });
    assert.equal(r.launchFailed, true, 'a silent browser must be a launch failure');
    assert.equal(r.launchOutcome, 'no-endpoint');
    assert.equal(r.launchAttempts, 2, 'the launch is retried, and both attempts are counted');
    assert.match(r.error, /exit null/);
    assert.match(r.error, /THIS IS THE LAUNCH AND NOT THE PAGE/);
    assert.equal(r.html, '', 'nothing about the page should have been read');
  } finally { w.restore(); }
});

test('a launch that fails outright names the outcome, and no assertion about the program runs', async (t) => {
  if (!realChrome) return t.skip('no chrome on this box');
  const w = withWrapper('exit 3');
  try {
    const r = await dumpPageWhenReady(pageIn(w.dir), { launchCeilingMs: 3000, launchAttempts: 2, deadlineMs: 5000 });
    assert.equal(r.launchFailed, true, 'the launcher must say the launch failed');
    assert.equal(r.launchOutcome, 'exited-before-endpoint');
    assert.match(r.error, /the browser exited \(3\) before it printed a DevTools endpoint/);
    assert.match(r.error, /no assertion about the program under test has run/);
    assert.equal(r.html, '', 'a launch failure must not read the page');
    assert.equal(r.ready, false);
  } finally { w.restore(); }
});
