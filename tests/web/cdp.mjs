// Minimal Chrome DevTools Protocol driver (no npm): launches headless Chrome, opens a page,
// evaluates expressions, takes screenshots and collects console output.
import { launchChromeOnPort } from '../_chrome_page.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// THE PORT IS THE OS'S, NOT A NUMBER WE DREW. This defaulted to `9333 + Math.floor(Math.random() *
// 500)`, which overlaps tests/chrome_driver.mjs's 9300..9899 range over five hundred ports - so the
// two harnesses could collide with each other, not only with another job on the runner. launch()
// now asks the OS (--remote-debugging-port=0) and learns the port from Chrome's own "DevTools
// listening on" line. No caller passed a port, so there is none to keep compatible; a caller that
// wants one gets the OS's and reads it back off the returned api.
export async function launch({ args = [], bin = 'google-chrome' } = {}) {
  if (process.env.RUU_BROWSER) return (await import('./pwcdp.mjs')).launch();
  const launched = await launchChromeOnPort(['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--autoplay-policy=no-user-gesture-required', '--window-size=900,900', ...args, 'about:blank'],
    { bin, deadlineMs: 15000 });
  const port = launched.port;
  const proc = launched.child;
  let targets = null;
  for (let i = 0; i < 100 && !targets; i++) {
    await sleep(100);
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { /* not up yet */ }
  }
  if (!targets) {
    proc.kill();
    throw new Error(`the browser started on port ${port} but no page target answered within 10 s (chrome stderr tail ${JSON.stringify(launched.stderrTail())}) - a harness condition, not a failure of the page under test`);
  }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map(); const logs = []; const listeners = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const { res, rej } = pending.get(d.id); pending.delete(d.id); d.error ? rej(new Error(d.error.message)) : res(d.result); }
    else if (d.method === 'Runtime.consoleAPICalled') logs.push(`${d.params.type}: ${d.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    else if (d.method === 'Runtime.exceptionThrown') logs.push(`exception: ${d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text}`);
    else listeners.forEach((l) => l(d));
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  const api = {
    // WHICH PORT, so a caller can say it and a test can check it: the value is the one Chrome
    // reported, not one this file chose.
    port,
    send, logs, listeners,
    async goto(url) { await send('Page.navigate', { url }); await sleep(300); },
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
      return r.result.value;
    },
    async waitFor(expr, ms = 8000) {
      const t = Date.now();
      while (Date.now() - t < ms) { try { if (await api.eval(expr)) return true; } catch { /* page not ready */ } await sleep(80); }
      throw new Error('timeout waiting for ' + expr);
    },
    async screenshot(path) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path, Buffer.from(r.data, 'base64'));
    },
    async click(sel) {
      const p = await api.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
      if (!p) throw new Error('click: no element ' + sel);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0 });
    },
    async type(text) { await send('Input.insertText', { text }); },
    async key(key, { code = key, modifiers = 0, vk = 0, text } = {}) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode: vk, text });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode: vk });
    },
    close() { try { ws.close(); } catch {} proc.kill('SIGKILL'); },
  };
  return api;
}
