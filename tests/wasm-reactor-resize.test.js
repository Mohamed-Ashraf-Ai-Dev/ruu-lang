// RATIO-MATRIX: the reactor page runs at ratios 1, 2 and 3. Its clicks are a FRACTION of the canvas's
// CSS box, and the framebuffer is a fixed 100x60 (then 200x80) device surface whatever the screen does,
// so the mapping from a tap to a framebuffer pixel is the thing a ratio can break and the thing this
// file measures. Verified in CI only: the page needs the wasm backend, which needs zig.
// The reactor page follows the framebuffer: a new fb_init size reaches the canvas, a program that
// first calls fb_init from frame() still gets a canvas, and a draw that throws is shown in the
// page's output instead of silently stopping the loop. Real headless Chrome; skipped without zig,
// Chrome or a global WebSocket.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';
import { chromeBin, withPage, sleep } from './chrome_driver.mjs';
import { RATIOS, ratioName } from './_render_ratios.mjs';

const wasm = getBackend('wasm');
const skip = !wasm.available().ok ? 'wasm backend unavailable (no zig)' : !chromeBin ? 'no Chrome found' : typeof WebSocket === 'undefined' ? 'no global WebSocket' : false;
const dir = mkdtempSync(join(tmpdir(), 'ruu-resize-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const pageFor = (name, src) => {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, src);
  const html = join(dir, `${name}.html`);
  writeFileSync(html, wasm.emit(compileFileToIr(f).optimized, { target: 'html' }).files[0].contents);
  return `file://${html}`;
};
// c is the framebuffer (canvas.$fb; the screen canvas itself is screen sized), s the screen canvas.
const canvas = (page, expr) => page.ev(`(() => { const s = document.getElementById('screen'); const c = s.$fb || s; return ${expr}; })()`);
const pixel = (page, x, y) => canvas(page, `Array.from(c.getContext('2d').getImageData(${x}, ${y}, 1, 1).data).join(',')`);
const click = async (page, x, y) => {
  const r = JSON.parse(await page.ev("JSON.stringify(document.getElementById('screen').getBoundingClientRect())"));
  const w = await canvas(page, 'c.width'), h = await canvas(page, 'c.height');
  const p = { x: r.x + (r.width * (x + 0.5)) / w, y: r.y + (r.height * (y + 0.5)) / h };
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(300);
};

for (const dpr of RATIOS) {
  test(ratioName('a new fb_init size reaches the canvas, and the pointer maps to the new size', dpr), { skip, timeout: 120000 }, async () => {
  const url = pageFor('resize', `fn main() { wasm::fb_init(100, 60); wasm::fb_fill(0xff0000ff); }
export fn pointer_down(x: int32, y: int32) {
  if wasm::fb_width() == 100 {
    wasm::fb_init(200, 80);
    wasm::fb_fill(0x0000ffff);
  } else {
    wasm::fb_set(x, y, 0x00ff00ff);
  }
}`);
  await withPage(url, async (page) => {
    await sleep(500);
    assert.equal(await canvas(page, 'c.width + "x" + c.height'), '100x60');
    assert.equal(await pixel(page, 5, 5), '255,0,0,255');
    await click(page, 10, 10);
    assert.equal(await canvas(page, 'c.width + "x" + c.height'), '200x80');
    assert.equal(await pixel(page, 150, 70), '0,0,255,255');
    await click(page, 150, 70);
    assert.equal(await pixel(page, 150, 70), '0,255,0,255', 'a click at the right edge lands on that pixel, not a 100 px wide mapping');
    assert.deepEqual(page.errors, []);
  }, { width: 700, height: 900, dpr });
  });
}

for (const dpr of RATIOS) {
  test(ratioName('a program that calls fb_init first from frame() still gets its canvas', dpr), { skip, timeout: 120000 }, async () => {
  const url = pageFor('late', `fn main() { print("started"); }
export fn frame(ms: int32) {
  if wasm::fb_width() == 0 { wasm::fb_init(64, 48); wasm::fb_fill(0x336699ff); }
}`);
  await withPage(url, async (page) => {
    await sleep(800);
    assert.equal(await canvas(page, 's.hidden'), false);
    assert.equal(await canvas(page, 'c.width + "x" + c.height'), '64x48');
    assert.equal(await pixel(page, 3, 3), '51,102,153,255');
  }, { width: 700, height: 900, dpr });
  });
}

for (const dpr of RATIOS) {
  test(ratioName('a failing draw is reported in the output and stops the loop', dpr), { skip, timeout: 120000 }, async () => {
  const url = pageFor('drawfail', `fn main() { wasm::fb_init(32, 32); wasm::fb_fill(0xffffffff); }
export fn pointer_down(x: int32, y: int32) { wasm::fb_set(1, 1, 0x000000ff); }`);
  await withPage(url, async (page) => {
    await sleep(500);
    await page.ev("CanvasRenderingContext2D.prototype.putImageData = function () { throw new Error('boom'); }; 0");
    await click(page, 5, 5);
    await sleep(300);
    const out = await page.ev("document.getElementById('out').textContent");
    assert.match(out, /draw error: boom/);
  }, { width: 700, height: 900, dpr });
  });
}
