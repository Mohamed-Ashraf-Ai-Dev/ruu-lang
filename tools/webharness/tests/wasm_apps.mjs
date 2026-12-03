// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The wasm backend's html target: examples/gfx/gfx_app.ruu draws every pixel into the wasm
// framebuffer and the page blits it. This checks the real pixels, the pointer forwarding and
// the page's WASI shim, not the compiler's own tests.
import { strict as assert } from 'node:assert';

export const name = 'wasm apps (framebuffer in the page)';

// Click a point given in framebuffer pixels, through the CSS-scaled canvas.
async function fbTap(page, fx, fy) {
  const box = await page.ev(`(() => { const c = document.getElementById('screen'); const r = c.getBoundingClientRect();
    return { left: r.left, top: r.top, w: r.width, h: r.height, cw: +c.dataset.fbWidth, ch: +c.dataset.fbHeight }; })()`);
  await page.clickAt(box.left + (fx + 0.5) * box.w / box.cw, box.top + (fy + 0.5) * box.h / box.ch);
  await page.ev('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  return box;
}

async function fbPixel(page, fx, fy) {
  // The canvas is screen sized; read the pixel under framebuffer pixel (fx, fy).
  return page.ev(`(() => { const c = document.getElementById('screen'); const sx = c.width / +c.dataset.fbWidth, sy = c.height / +c.dataset.fbHeight;
    return [...c.getContext('2d').getImageData(Math.floor((${fx} + 0.5) * sx), Math.floor((${fy} + 0.5) * sy), 1, 1).data]; })()`);
}

export const tests = [
  {
    name: 'gfx_app: framebuffer reaches the canvas, app chrome is hidden',
    fn: async ({ page, build }) => {
      await page.goto(build('examples/gfx/gfx_app.ruu', { backend: 'wasm' }), { waitMs: 30000 });
      await page.waitFor("document.getElementById('screen').hidden === false", { timeout: 20000, label: 'canvas shown' });
      const box = await page.ev(`(() => { const c = document.getElementById('screen'); return { w: +c.dataset.fbWidth, h: +c.dataset.fbHeight }; })()`);
      assert.equal(box.w, 240, 'framebuffer width');
      assert.equal(box.h, 280, 'framebuffer height');
      assert.equal(await page.ev("getComputedStyle(document.getElementById('args')).display"), 'none', 'arguments box hidden for an app');
      assert.equal(await page.ev("getComputedStyle(document.getElementById('run')).display"), 'none', 'Run hidden for an app');
      // The discs from shapes(): (30,150) red, (70,150) green, (110,150) blue.
      assert.deepEqual(await fbPixel(page, 30, 150), [220, 60, 60, 255], 'red disc');
      assert.deepEqual(await fbPixel(page, 70, 150), [60, 160, 80, 255], 'green disc');
      assert.deepEqual(await fbPixel(page, 110, 150), [60, 100, 220, 255], 'blue disc');
      const h = page.health();
      assert.deepEqual(h.errors, []);
      assert.deepEqual(h.crashes, []);
    },
  },
  {
    name: 'gfx_app: a tap on +1 rebuilds the frame (pointer forwarding works)',
    fn: async ({ page, build, shot }) => {
      await page.goto(build('examples/gfx/gfx_app.ruu', { backend: 'wasm' }), { waitMs: 30000 });
      await page.waitFor("document.getElementById('screen').hidden === false", { timeout: 20000 });
      const before = await page.ev(`document.getElementById('screen').toDataURL()`);
      // +1 button is at (10,76,64,36) in framebuffer pixels.
      await fbTap(page, 42, 94);
      const after = await page.ev(`document.getElementById('screen').toDataURL()`);
      assert.notEqual(after, before, 'the frame changed after the tap');
      await shot(await page.screenshot({ selector: '#screen' }), 'gfx-after-tap');
    },
  },
  {
    name: 'gfx_app: a touch tap works like a mouse tap',
    fn: async ({ page, build }) => {
      await page.goto(build('examples/gfx/gfx_app.ruu', { backend: 'wasm' }), { waitMs: 30000 });
      await page.waitFor("document.getElementById('screen').hidden === false", { timeout: 20000 });
      const before = await page.ev(`document.getElementById('screen').toDataURL()`);
      const box = await page.ev(`(() => { const c = document.getElementById('screen'); const r = c.getBoundingClientRect();
        return { left: r.left, top: r.top, w: r.width, h: r.height, cw: +c.dataset.fbWidth, ch: +c.dataset.fbHeight }; })()`);
      const x = box.left + 42 * box.w / box.cw, y = box.top + 94 * box.h / box.ch;
      await page.ev(`(() => { const c = document.getElementById('screen'); const o = { bubbles: true, clientX: ${x}, clientY: ${y}, pointerId: 1, pointerType: 'touch', isPrimary: true };
        c.dispatchEvent(new PointerEvent('pointerdown', o)); c.dispatchEvent(new PointerEvent('pointerup', o)); })()`);
      await page.ev('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      const after = await page.ev(`document.getElementById('screen').toDataURL()`);
      assert.notEqual(after, before, 'a touch tap changed the frame');
    },
  },
  {
    name: 'wasm script program: stdout, stderr and the exit code in the page',
    fn: async ({ page, build, artifacts }) => {
      const { writeFileSync } = await import('node:fs');
      const src = `${artifacts}/hello.ruu`;
      writeFileSync(src, `fn main() {
  print("hello from wasm");
  io::eprint("a warning");
}
`);
      await page.goto(build(src, { backend: 'wasm' }), { waitMs: 30000 });
      // A script program (no export fn) waits for the Run button; only a reactor self-starts.
      await page.click('#run');
      await page.waitForText('#status', 'exit code');
      assert.match(await page.text('#out'), /hello from wasm/);
      assert.equal(await page.ev("document.querySelectorAll('#out .err').length"), 1, 'stderr is in its own span');
      assert.match(await page.ev("document.querySelector('#out .err').textContent"), /a warning/);
      assert.equal(await page.text('#status'), 'exit code 0');
      assert.equal(await page.ev("document.getElementById('screen').hidden"), true, 'no canvas for a script program');
      assert.notEqual(await page.ev("getComputedStyle(document.getElementById('args')).display"), 'none', 'a script program keeps its arguments box');
    },
  },
  {
    name: 'wasm script program: stdin reaches the program',
    fn: async ({ page, build, artifacts }) => {
      const { writeFileSync } = await import('node:fs');
      const src = `${artifacts}/readstdin.ruu`;
      writeFileSync(src, `fn main() {
  let line = match io::read_line() {
    Ok(t) => t,
    Err(e) => "error",
  };
  print("got: {line}");
}
`);
      await page.goto(build(src, { backend: 'wasm' }), { waitMs: 30000 });
      await page.type('#input', 'typed in the page');
      await page.click('#run');
      await page.waitForText('#out', 'got:');
      assert.match(await page.text('#out'), /got: typed in the page/);
    },
  },
];
