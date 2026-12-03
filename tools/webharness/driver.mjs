// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A headless-Chrome driver over the DevTools protocol, for the web regression suite.
// No packages: node's own WebSocket, node:zlib for PNGs, chrome from the PATH.
//
//   const browser = await launch();                    // one browser for the whole file
//   const page = await browser.page();                 // a fresh tab
//   await page.goto(url);                              // waits for the load event
//   await page.click('#run');                          // a real mouse press at the element
//   await page.touch('#canvas');                       // a real touch tap
//   await page.type('#name', 'Mo');
//   const img = await page.screenshot();               // decoded RGBA, see png.mjs
//   await browser.close();
//
// Every page records console messages, uncaught exceptions, failed requests, dialogs and
// crashes; tests assert on them instead of on stderr.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode, encode } from './png.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const chromeBin = ['google-chrome', 'chromium', 'chromium-browser', 'google-chrome-stable']
  .find((b) => spawnSync('which', [b], { encoding: 'utf8' }).status === 0) ?? null;

export const haveChrome = !!chromeBin;

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = new Set(); }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', () => rej(new Error('cdp: cannot connect')), { once: true });
    });
    const c = new Cdp(ws);
    ws.addEventListener('message', (m) => {
      const d = JSON.parse(m.data);
      if (d.id && c.pending.has(d.id)) {
        const { res, rej } = c.pending.get(d.id);
        c.pending.delete(d.id);
        d.error ? rej(new Error(`cdp ${d.error.message}`)) : res(d.result);
      } else if (d.method) {
        for (const l of c.listeners) l(d);
      }
    });
    ws.addEventListener('close', () => { for (const { rej } of c.pending.values()) rej(new Error('cdp: closed')); c.pending.clear(); });
    return c;
  }
  // sessionId, when given, rides at the top level of the message (flat mode), not in params.
  send(method, params = {}, sessionId = undefined) {
    return new Promise((res, rej) => {
      const id = ++this.id;
      this.pending.set(id, { res, rej });
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      this.ws.send(JSON.stringify(msg));
    });
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  close() { try { this.ws.close(); } catch { /* already gone */ } }
}

export async function launch({ headless = true, width = 390, height = 844, dpr = 2, args = [] } = {}) {
  if (!chromeBin) throw new Error('no chrome on this machine');
  const profile = mkdtempSync(join(tmpdir(), 'ruu-web-'));
  const flags = [
    headless ? '--headless=new' : '--headless=new',
    '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--allow-file-access-from-files',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    ...args, 'about:blank',
  ];
  const proc = spawn(chromeBin, flags, { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort');
  let port = 0;
  for (let i = 0; i < 100; i++) {
    if (existsSync(portFile)) { port = Number(readFileSync(portFile, 'utf8').split('\n')[0]); if (port) break; }
    await sleep(100);
  }
  if (!port) { proc.kill('SIGKILL'); throw new Error('chrome did not start (no DevToolsActivePort)'); }
  // One browser-level connection for target management.
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const browser = await Cdp.connect(version.webSocketDebuggerUrl);
  const b = {
    proc, port, browser,
    async page(opts = {}) {
      const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
      return openPage(browser, targetId, { width, height, dpr, ...opts });
    },
    async close() {
      b.closed = true;
      browser.close();
      const gone = new Promise((r) => proc.once('exit', r));
      proc.kill('SIGKILL');
      await Promise.race([gone, sleep(3000)]);
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* best effort */ }
    },
  };
  return b;
}

async function openPage(browser, targetId, { width, height, dpr }) {
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  // A flattened session needs its own channel: wrap send/on with the sessionId.
  const send = (method, params = {}) => browser.send(method, params, sessionId);
  const page = {
    targetId,
    console: [],      // {type, text} for console.log/warn/error and friends
    errors: [],       // uncaught exceptions, as text
    logEntries: [],   // Log.entryAdded (network errors, CSP, deprecations)
    requestFailures: [], // {url, errorText}
    dialogs: [],      // alert/confirm/prompt text (auto-dismissed)
    crashes: [],
    routes: [],       // {pattern, body, contentType, status}
    closed: false,
  };
  browser.on((d) => {
    if (d.sessionId !== sessionId) return;
    const p = d.params ?? {};
    switch (d.method) {
      case 'Runtime.consoleAPICalled': {
        const text = (p.args ?? []).map((a) => a.value !== undefined ? String(a.value) : a.unserializableValue ?? a.description ?? a.type).join(' ');
        page.console.push({ type: p.type, text });
        break;
      }
      case 'Runtime.exceptionThrown': {
        const e = p.exceptionDetails;
        page.errors.push(e.exception?.description ?? e.text ?? 'exception');
        break;
      }
      case 'Log.entryAdded':
        page.logEntries.push({ level: p.entry.level, source: p.entry.source, text: p.entry.text, url: p.entry.url });
        break;
      case 'Network.loadingFailed':
        if (!p.canceled) page.requestFailures.push({ errorText: p.errorText, type: p.type });
        break;
      case 'Page.javascriptDialogOpening':
        page.dialogs.push(p.message);
        send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
        break;
      case 'Inspector.targetCrashed':
      case 'Target.targetCrashed':
        page.crashes.push('target crashed');
        break;
      default: break;
    }
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

  const ev = async (expression, { awaitPromise = true } = {}) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(`page eval failed: ${d.exception?.description ?? d.text}\n  in: ${expression.slice(0, 300)}`);
    }
    return r.result.value;
  };

  Object.assign(page, {
    ev,
    async goto(url, { waitMs = 15000 } = {}) {
      page.console.length = 0; page.errors.length = 0; page.logEntries.length = 0;
      page.requestFailures.length = 0; page.dialogs.length = 0; page.crashes.length = 0;
      const loaded = new Promise((res) => {
        const off = browser.on((d) => {
          if (d.sessionId === sessionId && d.method === 'Page.loadEventFired') { off(); res('load'); }
        });
      });
      await send('Page.navigate', { url });
      await Promise.race([loaded, sleep(waitMs)]);
      // Let the first frame and any module import settle.
      await sleep(120);
      return page;
    },
    // Poll an expression until it is truthy. Returns the truthy value.
    async waitFor(expression, { timeout = 5000, interval = 50, label = expression } = {}) {
      const t0 = Date.now();
      let last;
      while (Date.now() - t0 < timeout) {
        try { last = await ev(expression); if (last) return last; } catch (e) { last = e.message; }
        await sleep(interval);
      }
      throw new Error(`waitFor timed out after ${timeout}ms: ${label}${last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''}`);
    },
    async waitForText(selector, text, opts = {}) {
      return page.waitFor(`(document.querySelector(${JSON.stringify(selector)})?.innerText ?? '').includes(${JSON.stringify(text)})`, { label: `${selector} contains ${JSON.stringify(text)}`, ...opts });
    },
    async box(selector) {
      const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null;
        e.scrollIntoView({ block: 'center', inline: 'center' });
        const b = e.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height, left: b.left, top: b.top }; })()`);
      if (!r) throw new Error(`no element matching ${selector}`);
      return r;
    },
    // A real mouse press + release at the element's centre (or offset from it).
    async click(selector, { dx = 0, dy = 0 } = {}) {
      const b = await page.box(selector);
      const x = b.x + dx, y = b.y + dy;
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await sleep(60);
    },
    async clickAt(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await sleep(60);
    },
    // Click the first element matching `selector` whose trimmed text is exactly `text`.
    async clickText(selector, text) {
      const r = await ev(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.trim() === ${JSON.stringify(text)});
        if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      if (!r) throw new Error(`no ${selector} with text ${JSON.stringify(text)}`);
      await page.clickAt(r.x, r.y);
    },
    // A real touch tap (pointerdown/up with pointerType touch).
    async touch(selector, { dx = 0, dy = 0 } = {}) {
      const b = await page.box(selector);
      const pts = [{ x: b.x + dx, y: b.y + dy }];
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts });
      await sleep(40);
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(80);
    },
    async drag(selector, from, to, steps = 8) {
      const b = await page.box(selector);
      const at = (p) => ({ x: b.left + p.x, y: b.top + p.y });
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at(from) });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at(from), button: 'left', clickCount: 1 });
      for (let i = 1; i <= steps; i++) {
        const p = { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps };
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at(p), button: 'left', buttons: 1 });
        await sleep(16);
      }
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at(to), button: 'left', clickCount: 1 });
      await sleep(80);
    },
    async type(selector, text) {
      await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('no ' + ${JSON.stringify(selector)}); e.focus(); })()`);
      await send('Input.insertText', { text });
      await sleep(80);
    },
    // A named key ("Enter", "Tab", "Backspace", "ArrowDown"...).
    async key(key, { code, keyCode, text } = {}) {
      const base = { key, code: code ?? key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, text };
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base });
      if (text) await send('Input.dispatchKeyEvent', { type: 'char', ...base });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      await sleep(60);
    },
    async scroll(selector, dy = 400) {
      await ev(`document.querySelector(${JSON.stringify(selector)}).scrollBy(0, ${dy})`);
      await sleep(80);
    },
    text: (selector) => ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e ? e.innerText : null; })()`),
    html: (selector) => ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e ? e.innerHTML : null; })()`),
    count: (selector) => ev(`document.querySelectorAll(${JSON.stringify(selector)}).length`),
    // Screenshot as decoded pixels {width, height, data: RGBA}.
    async screenshot({ selector = null, fullPage = false, format = 'png' } = {}) {
      const params = { format };
      if (selector) {
        const b = await page.box(selector);
        params.clip = { x: b.left, y: b.top, width: Math.max(1, b.w), height: Math.max(1, b.h), scale: 1 };
      } else if (fullPage) {
        const m = await send('Page.getLayoutMetrics');
        const cs = m.cssContentSize ?? m.contentSize;
        params.clip = { x: 0, y: 0, width: Math.ceil(cs.width), height: Math.ceil(cs.height), scale: 1 };
      }
      const r = await send('Page.captureScreenshot', params);
      return decode(Buffer.from(r.data, 'base64'));
    },
    async shot(path, opts = {}) {
      const img = await page.screenshot(opts);
      writeFileSync(path, encode(img));
      return img;
    },
    // Serve a local body for matching requests (fetch/XHR and module imports), for offline
    // tests and for vendored libraries. Call before goto().
    async route(pattern, { file, body, contentType = 'application/javascript', status = 200 } = {}) {
      page.routes.push({ pattern, file, body, contentType, status });
      if (page.routes.length === 1) {
        await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
        browser.on((d) => {
          if (d.sessionId !== sessionId || d.method !== 'Fetch.requestPaused') return;
          const url = d.params.request.url;
          const hit = page.routes.find((r) => (r.pattern instanceof RegExp ? r.pattern.test(url) : url.includes(r.pattern)));
          if (!hit) { send('Fetch.continueRequest', { requestId: d.params.requestId }).catch(() => {}); return; }
          const payload = hit.file ? readFileSync(hit.file) : Buffer.from(hit.body ?? '');
          send('Fetch.fulfillRequest', {
            requestId: d.params.requestId,
            responseCode: hit.status,
            responseHeaders: [{ name: 'content-type', value: hit.contentType }, { name: 'access-control-allow-origin', value: '*' }],
            body: payload.toString('base64'),
          }).catch(() => {});
        });
      }
    },
    // Nothing on the page may reach the network: every request fails like an offline phone.
    async offline() {
      await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    },
    async online() {
      await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    },
    async setViewport({ width: w, height: h, dpr: d = 2 }) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: d, mobile: true });
      await sleep(80);
    },
    // The colour of one canvas pixel, straight from the live canvas.
    canvasPixel: (selector, x, y) => ev(`(() => { const c = document.querySelector(${JSON.stringify(selector)}); if (!c || !c.getContext) return null;
      return [...c.getContext('2d').getImageData(${Math.round(x)}, ${Math.round(y)}, 1, 1).data]; })()`),
    canvasDataUrl: (selector) => ev(`document.querySelector(${JSON.stringify(selector)}).toDataURL()`),
    // A stable summary of a canvas: how many pixels are not transparent/black, and a hash.
    canvasStats: (selector) => ev(`(() => { const c = document.querySelector(${JSON.stringify(selector)}); if (!c || !c.getContext) return null;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let lit = 0, sum = 0; const colors = new Map();
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] > 8) { lit++; sum = (sum * 31 + d[i] * 7 + d[i+1] * 13 + d[i+2] * 17) >>> 0; }
        if (d[i + 3] > 8) { const k = d[i] + ',' + d[i+1] + ',' + d[i+2]; colors.set(k, (colors.get(k) || 0) + 1); }
      }
      const top = [...colors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
      return { width: c.width, height: c.height, lit, hash: sum, colors: top }; })()`),
    async close() {
      if (page.closed) return;
      page.closed = true;
      await browser.send('Target.closeTarget', { targetId }).catch(() => {});
    },
    // Everything a test should assert on, in one object.
    health() {
      return {
        errors: page.errors.slice(),
        consoleErrors: page.console.filter((m) => m.type === 'error' || m.type === 'assert').map((m) => m.text),
        consoleWarnings: page.console.filter((m) => m.type === 'warning').map((m) => m.text),
        logErrors: page.logEntries.filter((e) => e.level === 'error').map((e) => `${e.source}: ${e.text}`),
        requestFailures: page.requestFailures.slice(),
        dialogs: page.dialogs.slice(),
        crashes: page.crashes.slice(),
      };
    },
  });
  return page;
}
