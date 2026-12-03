// A small headless-Chrome driver over the DevTools protocol, for the tests that need a real
// browser. Not a test file. chromeBin is undefined when no browser is installed.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const chromeBin = ['google-chrome', 'chromium', 'chromium-browser'].find((b) => spawnSync('which', [b]).status === 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };

// Opens file:// url at a phone-sized viewport, hands `use` a page object, always cleans up.
export async function withPage(url, use, { width = 390, height = 800, dpr = 2, args = ['--disable-gpu'] } = {}) {
  const prof = mkdtempSync(join(tmpdir(), 'ruu-chr-'));
  const port = 9300 + Math.floor(Math.random() * 600);
  const chrome = spawn(chromeBin, ['--headless=new', '--no-sandbox', ...args, `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
  try {
    let target;
    for (let i = 0; i < 60 && !target; i++) {
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch { /* not up yet */ }
      if (!target) await sleep(200);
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
    const gone = new Promise((r) => chrome.once('exit', r));
    chrome.kill('SIGKILL');
    await gone;
    await sleep(300);
    rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
