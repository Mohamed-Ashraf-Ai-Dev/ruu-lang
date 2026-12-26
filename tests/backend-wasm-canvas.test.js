// RATIO-MATRIX: the framebuffer test runs at ratios 1, 2 and 3. Its clicks are mapped through the
// canvas's rect as a FRACTION of the CSS box, so they land on the same framebuffer pixel at any ratio,
// and the framebuffer itself is a fixed 160x120 device-pixel surface whatever the screen does.
// RATIO-GAP, and it is the second test in this file: "gfx app page" compares the canvas pixels with
// the interpreter's 240x280 picture and the canvas is the backing store, which is the logical size
// times the ratio - so above ratio 1 that comparison is between two different sizes, and it stays at
// ratio 1 until it is rewritten to compare in logical units.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { launchChromeOnPort } from './_chrome_page.mjs';
import { RATIOS, ratioName, chromeArgsForRatio } from './_render_ratios.mjs';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

const wasm = getBackend('wasm');
const chrome = [process.env.CHROME_BIN, 'google-chrome', 'chromium', 'chromium-browser'].filter(Boolean)
  .find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0);
const skip = !wasm.available().ok ? 'wasm backend unavailable' : !chrome ? 'no Chrome found' : typeof WebSocket === 'undefined' ? 'no global WebSocket' : false;

const SRC = `fn rgba(r: int32, g: int32, b: int32) -> uint32 {
  return ((r as uint32) << 24) | ((g as uint32) << 16) | ((b as uint32) << 8) | 255;
}
fn paint() {
  wasm::fb_fill(0x202020ff);
  let px = wasm::state_i(0) as int32;
  let py = wasm::state_i(1) as int32;
  wasm::fb_rect(px - 10, py - 10, 20, 20, 0xff4040ff);
  wasm::fb_blend(px, py, 0xffffff80);
}
export fn pointer_down(x: int32, y: int32) { wasm::state_set_i(0, x as int64); wasm::state_set_i(1, y as int64); paint(); print("down " + to_string(x) + "," + to_string(y)); }
export fn pointer_move(x: int32, y: int32) { wasm::state_set_i(0, x as int64); wasm::state_set_i(1, y as int64); paint(); }
export fn pointer_up(x: int32, y: int32) { print("up " + to_string(x) + "," + to_string(y)); }
fn main() {
  wasm::fb_init(160, 120);
  wasm::state_set_i(0, 80);
  wasm::state_set_i(1, 60);
  paint();
  print("ready");
}
`;

for (const dpr of RATIOS) {
  test(ratioName('canvas page: pixels reach the canvas and a pointer press calls pointer_down with framebuffer coordinates', dpr), { skip, timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-canvas-'));
  const src = join(dir, 'main.ruu');
  writeFileSync(src, SRC);
  const artifact = wasm.emit(compileFileToIr(src).optimized, { target: 'html' });
  const page = join(dir, 'program.html');
  writeFileSync(page, artifact.files[0].contents);
  // THE PORT IS THE OS'S TO PICK, AND THE LAUNCH IS THE LAUNCHER'S TO REPORT. This used to choose
  // `20000 + random(0..20000)`, which two jobs on one runner can both choose, and then poll 100
  // times at 200 ms and assert `Chrome started` - an assertion that cannot tell "Chrome never
  // started" from "Chrome started and the endpoint never answered". It failed that way in CI on
  // branches that change two workflow files, while the next test in this same file reached Chrome
  // on the same runner. `launchChromeOnPort` passes `--remote-debugging-port=0`, learns the port
  // from Chrome's own `DevTools listening on ws://127.0.0.1:PORT/` line, and throws a NAMED error
  // carrying the port, the deadline and Chrome's stderr.
  const { child: ch, port, stderrTail } = await launchChromeOnPort(
    ['--headless=new', '--no-sandbox', '--disable-gpu', `--user-data-dir=${join(dir, 'profile')}`, '--window-size=700,900', ...chromeArgsForRatio(dpr, []), 'about:blank']);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    let tabs = null;
    for (let i = 0; i < 100 && !tabs; i++) {
      try { const t = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (t.find((x) => x.type === 'page')) tabs = t; } catch { /* not up yet */ }
      if (!tabs) await sleep(200);
    }
    assert.ok(tabs, `the DevTools page target never appeared on port ${port} (endpoint was up, so this is the target list and not the launch); chrome stderr: ${JSON.stringify(stderrTail())}`);
    const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result.result.value;
    await send('Page.enable');
    await send('Page.navigate', { url: `file://${page}` });
    const deadline = performance.now() + 15000;
    let state;
    do {
      state = await ev(`(() => {
        const screen = document.getElementById('screen');
        return {
          readyState: document.readyState,
          hasScreen: screen !== null,
          hidden: screen?.hidden ?? null,
          width: screen?.$fb?.width ?? screen?.width ?? null,
          height: screen?.$fb?.height ?? screen?.height ?? null,
          output: document.getElementById('out')?.textContent?.slice(0, 300) ?? null,
        };
      })()`);
      if (state?.hidden === false && state.output === 'ready\n') break;
      await sleep(50);
    } while (performance.now() < deadline);
    assert.ok(state?.hidden === false && state.output === 'ready\n',
      `canvas never became visible and ready: ${JSON.stringify(state ?? { pageState: 'unavailable' })}`);
    const pix = (x, y) => ev(`Array.from((document.getElementById('screen').$fb || document.getElementById('screen')).getContext('2d').getImageData(${x},${y},1,1).data).join(',')`);
    assert.equal(await ev("document.getElementById('screen').hidden"), false);
    assert.equal(await ev("(document.getElementById('screen').$fb || document.getElementById('screen')).width"), 160);
    assert.equal(await ev("(document.getElementById('screen').$fb || document.getElementById('screen')).height"), 120);
    assert.equal(await ev("document.getElementById('out').textContent"), 'ready\n');
    assert.equal(await pix(5, 5), '32,32,32,255');
    assert.equal(await pix(80, 60), '255,160,160,255');
    assert.equal(await pix(130, 30), '32,32,32,255');
    const r = JSON.parse(await ev("JSON.stringify(document.getElementById('screen').getBoundingClientRect())"));
    const cx = r.x + (r.width * 130) / 160, cy = r.y + (r.height * 30) / 120;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'left', clickCount: 1 });
    await sleep(300);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'left', clickCount: 1 });
    await sleep(300);
    assert.equal(await pix(130, 30), '255,160,160,255');
    assert.equal(await pix(80, 60), '32,32,32,255');
    assert.equal(await ev("document.getElementById('out').textContent"), 'ready\ndown 130,30\nup 130,30\n');
    ws.close();
  } finally {
    const closed = new Promise((r) => ch.once('exit', r));
    ch.kill();
    await Promise.race([closed, sleep(3000)]);
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* Chrome may still be flushing its profile; the temp dir is not part of the result */ }
  }
  });
}

test('gfx app page: taps on its buttons change the count and the canvas equals the interpreter picture', { skip, timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-canvas-'));
    const artifact = wasm.emit(compileFileToIr('examples/gfx/gfx_app.ruu').optimized, { target: 'html' });
  const page = join(dir, 'program.html');
  writeFileSync(page, artifact.files[0].contents);
  const { child: ch, port } = await launchChromeOnPort(
    ['--headless=new', '--no-sandbox', '--disable-gpu', `--user-data-dir=${join(dir, 'profile')}`, '--window-size=700,900', 'about:blank']);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    let tabs = null;
    for (let i = 0; i < 100 && !tabs; i++) {
      try { const t = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (t.find((x) => x.type === 'page')) tabs = t; } catch { /* not up yet */ }
      if (!tabs) await sleep(200);
    }
    assert.ok(tabs, 'Chrome started');
    const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result.result.value;
    await send('Page.enable');
    await send('Page.navigate', { url: `file://${page}` });
    await sleep(2000);
    const grab = `(() => { const c = (document.getElementById('screen').$fb || document.getElementById('screen')); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const o = []; for (let i = 0; i < d.length; i += 4) o.push(d[i], d[i + 1], d[i + 2]); return o.join(' '); })()`;
    assert.equal(await ev("(document.getElementById('screen').$fb || document.getElementById('screen')).width"), 240);
    assert.equal(await ev("(document.getElementById('screen').$fb || document.getElementById('screen')).height"), 280);
    const r = JSON.parse(await ev("JSON.stringify(document.getElementById('screen').getBoundingClientRect())"));
    const at = (x, y) => [r.x + (r.width * x) / 240, r.y + (r.height * y) / 280];
    const mouse = async (type, x, y) => { const [cx, cy] = at(x, y); await send('Input.dispatchMouseEvent', { type, x: cx, y: cy, button: 'left', clickCount: 1 }); await sleep(120); };
    const tap = async (x, y) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); };
    const first = await ev(grab);
    await mouse('mouseMoved', 42, 94);
    await mouse('mousePressed', 42, 94);
    const held = await ev(grab);
    await mouse('mouseReleased', 42, 94);
    assert.notEqual(held, first, 'a held button looks pressed');
    for (let i = 0; i < 3; i++) await tap(42, 94);
    await tap(116, 94);
    await mouse('mouseMoved', 190, 90);
    await mouse('mousePressed', 190, 90);
    await mouse('mouseMoved', 190, 160);
    await mouse('mouseReleased', 190, 160);
    // +1 four times, -1 once, then a press on reset slid off it: the demo's final picture.
    const ppm = spawnSync(process.execPath, ['bin/ruu.js', 'run', '--cap=args', 'examples/gfx/gfx_fb_demo.ruu', '--', 'ppm'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout;
    assert.equal(await ev(grab), ppm.split('\n').slice(3).join(' ').trim());
    ws.close();
  } finally {
    const closed = new Promise((r) => ch.once('exit', r));
    ch.kill();
    await Promise.race([closed, sleep(3000)]);
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* Chrome may still be flushing its profile; the temp dir is not part of the result */ }
  }
});
