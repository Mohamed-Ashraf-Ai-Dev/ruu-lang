// A small headless-Chrome driver over the DevTools protocol, for the tests that need a real
// browser. Not a test file. chromeBin is undefined when no browser is installed.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnBrowser, stopBrowser, removeDir } from './browser_group.mjs';
import { launchChromeOnPort } from './_chrome_page.mjs';
import { join } from 'node:path';

export const chromeBin = ['google-chrome', 'chromium', 'chromium-browser'].find((b) => spawnSync('which', [b]).status === 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };

// HOW LONG A COLD CHROME GETS BEFORE WE CALL IT A FAILURE. It used to be 60 polls at 200 ms, a 12 s
// ceiling that a shared runner exceeded: run 50058120237 lane 0 measured a 13.56 s cold start, and
// the loop then dereferenced an undefined target and reported "Cannot read properties of undefined
// (reading 'webSocketDebuggerUrl')" - a message that names neither the browser nor the wait. The
// default is now 30 s, which is three times the slowest cold start on record here, and a lane can
// tighten or widen it per file with RUU_CHROME_READY_MS without editing this file.
const READY_MS = Number(process.env.RUU_CHROME_READY_MS || 30000);
const READY_POLL_MS = 200;

// Opens file:// url at a phone-sized viewport, hands `use` a page object, always cleans up.
export async function withPage(url, use, { width = 390, height = 800, dpr = 2, args = ['--disable-gpu'], readyMs = READY_MS } = {}) {
  // THE PORT IS THE OS'S, NOT A NUMBER WE DREW. This used to be `9300 + Math.floor(Math.random() *
  // 600)` - six hundred ports shared by every job on the runner, and the same range family as
  // tests/web/cdp.mjs, so two harnesses could collide with each other as well as with another job.
  // That is the defect that cost #436 a gate: the browser could not be reached and the failure was
  // reported as a failed canvas test, which is the wrong error and worse than the flake.
  //
  // launchChromeOnPort asks the OS for the port and learns it from Chrome's own "DevTools listening
  // on" line. spawnBrowser is passed in because the process group is this file's to own - stopBrowser
  // can only reap a group that was spawned detached here - and the launch failure is a named
  // ChromeLaunchError rather than a poll that runs out.
  const launched = await launchChromeOnPort(['--headless=new', '--no-sandbox', ...args, 'about:blank'],
    { bin: chromeBin, spawnFn: spawnBrowser, deadlineMs: readyMs });
  const port = launched.port;
  const chrome = launched.child;
  const prof = launched.profile;
  try {
    let target;
    const polls = Math.max(1, Math.ceil(readyMs / READY_POLL_MS));
    let lastError = 'no answer from /json';
    const started = Date.now();
    for (let i = 0; i < polls && !target; i++) {
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch (e) { lastError = e.message; /* not up yet */ }
      if (!target) await sleep(READY_POLL_MS);
    }
    // A browser that never answered is a fact about the box, not a TypeError about a property of
    // undefined. Name the condition, the wait and what the last poll said, so the next reader knows
    // in the first second what took a lane 46 minutes to work out by hand.
    if (!target) {
      throw new Error(
        `the browser did not start: no page target on port ${port} after ${Date.now() - started} ms ` +
        `(${polls} polls of ${READY_POLL_MS} ms, ceiling ${readyMs} ms, binary ${chromeBin ?? 'none found'}, ` +
        `last poll: ${lastError}; chrome stderr tail ${JSON.stringify(launched.stderrTail())}). A cold Chrome on a loaded runner is the usual cause; this is a ` +
        `harness condition, not a failure of the program under test.`,
      );
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    let id = 0;
    const pending = new Map();
    const errors = [];
    ws.addEventListener('message', (m) => {
      const d = JSON.parse(m.data);
      if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
      else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
    });
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: true });
    await send('Page.navigate', { url });
    await sleep(800);
    const ev = async (expression) => {
      const r = (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result;
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const page = {
      ev, errors, send,
      // A real tap at the centre of the element (mouse events through the protocol).
      async tap(selector, dx = 0, dy = 0) {
        const r = JSON.parse(await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return 'null'; e.scrollIntoView({block:'center'}); const b = e.getBoundingClientRect(); return JSON.stringify({x: b.left + b.width / 2, y: b.top + b.height / 2}); })()`));
        if (!r) throw new Error(`no element ${selector}`);
        for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: r.x + dx, y: r.y + dy, button: 'left', clickCount: 1 });
        await sleep(150);
      },
      async type(selector, text) {
        await ev(`document.querySelector(${JSON.stringify(selector)}).focus()`);
        await send('Input.insertText', { text });
        await sleep(100);
      },
      async run() {
        await page.tap('#run');
        for (let i = 0; i < 100 && !(await ev("document.getElementById('out').dataset.done")); i++) await sleep(100);
        await sleep(200);
      },
      text: (selector) => ev(`document.querySelector(${JSON.stringify(selector)}).innerText`),
      async shot(path) {
        const r = await send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(path, Buffer.from(r.result.data, 'base64'));
      },
    };
    try { return await use(page); } finally { ws.close(); }
  } finally {
    await stopBrowser(chrome);
    await removeDir(prof);
  }
}
