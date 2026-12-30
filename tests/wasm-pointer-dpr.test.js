// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A click lands on the right framebuffer pixel at device pixel ratio 1 and 2, for a program that
// keeps its own framebuffer size (the page scales it) and one that follows the screen area
// (resize export). The canvas backing store is not the framebuffer: the picture is read from
// canvas.$fb. Real headless Chrome; skipped without zig, Chrome or a global WebSocket.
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
const dir = mkdtempSync(join(tmpdir(), 'ruu-ptr-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const pageFor = (name, src) => {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, src);
  const html = join(dir, `${name}.html`);
  writeFileSync(html, wasm.emit(compileFileToIr(f).optimized, { target: 'html' }).files[0].contents);
  return `file://${html}`;
};
const fbInfo = (page) => page.ev(`(() => { const c = document.getElementById('screen'); const f = c.$fb || c; return { w: f.width, h: f.height, cw: c.width, ch: c.height }; })()`);
const fbPixel = (page, x, y) => page.ev(`(() => { const c = document.getElementById('screen'); const f = c.$fb || c; return Array.from(f.getContext('2d').getImageData(${x}, ${y}, 1, 1).data).join(','); })()`);
// Click the centre of framebuffer pixel (x, y), given the framebuffer size fw x fh.
const click = async (page, x, y, fw, fh) => {
  const r = JSON.parse(await page.ev("JSON.stringify(document.getElementById('screen').getBoundingClientRect())"));
  const p = { x: r.x + (r.width * (x + 0.5)) / fw, y: r.y + (r.height * (y + 0.5)) / fh };
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(200);
};
const points = (w, h) => [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1], [Math.floor(w / 2), Math.floor(h / 2)], [7, 13], [w - 8, h - 14]];

for (const dpr of RATIOS) {
  test(ratioName('fixed-size framebuffer: clicks hit the right pixel', dpr), { skip, timeout: 120000 }, async () => {
    const url = pageFor(`fixed${dpr}`, `fn main() { wasm::fb_init(100, 60); wasm::fb_fill(0xff0000ff); }
export fn pointer_down(x: int32, y: int32) { wasm::fb_set(x, y, 0x00ff00ff); }`);
    await withPage(url, async (page) => {
      await sleep(500);
      const info = await fbInfo(page);
      assert.equal(`${info.w}x${info.h}`, '100x60');
      assert.notEqual(info.cw, 100, 'the canvas is screen sized, not framebuffer sized');
      for (const [x, y] of points(100, 60)) {
        assert.equal(await fbPixel(page, x, y), '255,0,0,255');
        await click(page, x, y, 100, 60);
        assert.equal(await fbPixel(page, x, y), '0,255,0,255', `click at ${x},${y} dpr ${dpr}`);
      }
      // Exactly the clicked pixels were set, nothing else.
      const green = await page.ev(`(() => { const c = document.getElementById('screen'); const f = c.$fb || c; const d = f.getContext('2d').getImageData(0, 0, f.width, f.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 1] === 255) n++; return n; })()`);
      assert.equal(green, new Set(points(100, 60).map((p) => p.join(','))).size);
      assert.deepEqual(page.errors, []);
    }, { width: 700, height: 900, dpr });
  });
  test(ratioName('screen-sized framebuffer (resize export): clicks hit the right pixel', dpr), { skip, timeout: 120000 }, async () => {
    const url = pageFor(`native${dpr}`, `export fn resize(w: int32, h: int32) { wasm::fb_init(w, h); wasm::fb_fill(0xff0000ff); }
export fn pointer_down(x: int32, y: int32) { wasm::fb_set(x, y, 0x00ff00ff); }
export fn frame(t: int32) { }
fn main() { }`);
    await withPage(url, async (page) => {
      await sleep(600);
      const info = await fbInfo(page);
      const rect = JSON.parse(await page.ev("JSON.stringify(document.getElementById('screen').getBoundingClientRect())"));
      assert.equal(info.w, info.cw);
      assert.ok(Math.abs(info.w - Math.round(rect.width * dpr)) <= 1, `one framebuffer pixel per device pixel: ${info.w} vs ${rect.width} css at dpr ${dpr}`);
      for (const [x, y] of points(info.w, info.h)) {
        await click(page, x, y, info.w, info.h);
        assert.equal(await fbPixel(page, x, y), '0,255,0,255', `click at ${x},${y} dpr ${dpr}`);
      }
      assert.deepEqual(page.errors, []);
    }, { width: 700, height: 900, dpr });
  });
}
