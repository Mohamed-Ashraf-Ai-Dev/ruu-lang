// RATIO-INDEPENDENT: it launches a browser to prove the LAUNCHER's named failure - a binary that is
// not there, an endpoint that never answers. It loads no page and reads no canvas, so a device pixel
// ratio would change nothing it asserts.
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// THE CONTROL FOR THE LAUNCHER'S NAMED OUTCOME. `launchChromeOnPort` exists because two tests could
// not tell a browser that never started from a page that answered wrongly: they chose their own
// port and asserted `Chrome started` after a fixed number of polls. Run 50300223181 lane 2 is that
// failure - `tests/backend-wasm-canvas.test.js` red on branches that change two workflow files,
// while the next test in the same file reached Chrome on the same runner.
//
// A fix that makes a red go away by making the test blind is worse than the red. So this asserts the
// other half: when the launch really does fail, the launcher says SO, in a named outcome that is not
// a test failure and that carries the evidence (port, wait, Chrome's stderr). The page-level failure
// path is unchanged and still asserted by the tests that own it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromeOnPort, ChromeLaunchError } from './_chrome_page.mjs';

test('a browser that cannot be started is a NAMED launch outcome, not a test failure', async () => {
  await assert.rejects(
    () => launchChromeOnPort(['--headless=new'], { bin: '/nonexistent/chrome-does-not-exist', deadlineMs: 3000 }),
    (err) => {
      assert.ok(err instanceof ChromeLaunchError, `expected ChromeLaunchError, got ${err?.name}: ${err?.message}`);
      assert.equal(err.outcome, 'chrome-launch-failed');
      assert.equal(typeof err.stderr, 'string', 'the launcher must carry the browser stderr, even when empty');
      assert.ok(err.waitedMs !== null && err.waitedMs >= 0, 'the launcher must say how long it waited');
      // The distinction this whole file exists for: a launch failure is not an assertion about the page.
      assert.notEqual(err.name, 'AssertionError');
      return true;
    });
});

test('a launched browser reports the port the OS chose, not a port the test guessed', async (t) => {
  let launched;
  try {
    launched = await launchChromeOnPort(['--headless=new', '--no-sandbox', '--disable-gpu'], { deadlineMs: 20000 });
  } catch (err) {
    if (err instanceof ChromeLaunchError) return t.skip(`no chrome on this box: ${err.message.slice(0, 120)}`);
    throw err;
  }
  try {
    assert.ok(Number.isInteger(launched.port) && launched.port > 0, `port was ${launched.port}`);
    const res = await fetch(`http://127.0.0.1:${launched.port}/json/version`);
    assert.equal(res.ok, true, `the endpoint on the OS-chosen port ${launched.port} did not answer`);
    const v = await res.json();
    assert.ok(typeof v['Browser'] === 'string' && v.Browser.length > 0, 'the endpoint answered but named no browser');
  } finally {
    launched.child.kill('SIGKILL');
  }
});
