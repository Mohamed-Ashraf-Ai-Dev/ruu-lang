// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The top-down room in a real browser, on the wasm+html target: the path where the gl host functions
// exist. Its headless run is asserted in tests/game_physics.test.js on the interpreter and js; this
// is the only place that can prove the room was drawn and the aim ray follows a pointer.
//
// Measured 2026-12-08 on a3e278b, headless Chrome, wasm+html, --cap=args: canvas 720x480 backing,
// scene lit, no page errors, and moving the pointer across the room draws the aim segment (green
// pixels rise and the frames differ). Without --cap=args the page reports os::args os::denied and
// exits 1 before drawing, so the build passes the capability.
import { strict as assert } from 'node:assert';
import { compare } from '../png.mjs';

const BUILD = { backend: 'wasm', target: 'html', extra: ['--cap=args'] };
const SEL = 'canvas:not(#screen)';

const count = (img) => {
  let lit = 0, green = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2], a = img.data[i + 3];
    if (a <= 8) continue;
    if ((r + g + b) / 3 > 30) lit++;
    if (g > 180 && r < 160 && b < 200) green++;
  }
  return { lit, green };
};

// Fractions of the canvas's CSS box: the numbers this suite reports are CSS pixels at the window
// width the runner uses, not backing-store pixels.
const moveTo = (fx, fy) => `(() => {
  const c = document.querySelector(${JSON.stringify(SEL)});
  const r = c.getBoundingClientRect();
  const x = r.left + r.width * ${fx}, y = r.top + r.height * ${fy};
  const o = { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' };
  c.dispatchEvent(new PointerEvent('pointermove', o));
  c.dispatchEvent(new MouseEvent('mousemove', o));
  return [Math.round(x), Math.round(y)];
})()`;

export const name = 'physics topdown demo';

export const tests = [
  {
    name: 'the room draws on the wasm+html target, and the aim ray follows the pointer',
    async fn({ page, build, shot }) {
      await page.goto(build('examples/game/physics_topdown.ruu', BUILD));
      await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
      await new Promise((r) => setTimeout(r, 1200));
      const box = await page.ev(`(() => { const c = document.querySelector(${JSON.stringify(SEL)});
        const r = c.getBoundingClientRect();
        return { w: c.width, h: c.height, css: Math.round(r.width) }; })()`);
      assert.equal(box.w, 720, 'canvas backing width');
      assert.equal(box.h, 480, 'canvas backing height');
      assert.ok(box.css > 100, `the canvas is laid out: ${box.css} CSS px wide`);
      // Baseline: the pointer sits on the player, so the aim segment is a few pixels long.
      await page.ev(moveTo(0.26, 0.5));
      await new Promise((r) => setTimeout(r, 300));
      const before = await page.screenshot({ selector: SEL });
      const b0 = count(before);
      assert.ok(b0.lit > 1000, `the room is drawn: ${b0.lit} lit pixels`);
      // Across the room: the segment is long, and it must show in the pixels.
      await page.ev(moveTo(0.92, 0.85));
      await new Promise((r) => setTimeout(r, 400));
      const after = await page.screenshot({ selector: SEL });
      const a0 = count(after);
      await shot(after, 'aim-across-the-room');
      const d = compare(before, after);
      assert.ok(d.diff > 200, `the frames differ where the aim moved: ${d.diff} pixels, max channel delta ${d.max}`);
      assert.ok(a0.green > b0.green, `the aim segment grew with the distance: ${b0.green} green pixels with the pointer on the player, ${a0.green} with it across the room`);
      const out = await page.ev(`((document.querySelector('#out') || {}).textContent || '')`);
      assert.ok(!/error|denied/i.test(out), `the page reports no runtime error: ${JSON.stringify(out.slice(0, 200))}`);
      const h = page.health();
      assert.deepEqual(h.errors, [], 'no uncaught errors');
      assert.deepEqual(h.consoleErrors, [], 'no console errors');
    },
  },
];
