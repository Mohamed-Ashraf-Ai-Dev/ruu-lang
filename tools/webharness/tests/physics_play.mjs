// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The playable physics demo's windowed path, in a real browser, on the wasm+html target. The
// headless path is asserted in tests/game_physics.test.js on the interpreter and js; nothing there
// can prove a pixel was drawn, which is what this suite is for.
//
// Measured 2026-12-08 on a3e278b + the demo commit, headless Chrome, wasm+html, --cap=args:
//   * the page builds and the program runs: gl::start returns 1 and frame 0 draws, and os::args
//     returns an empty list in the page, so the demo takes its interactive path (a probe that only
//     prints those three facts reports `probe args len 0`, `probe ctx 1`, `probe frame 0 drawn`).
//   * without --cap=args the same page reports `os::args needs the capability ... (os::denied)` and
//     exits 1 before any drawing, so every build here passes the capability.
//   * gl::start appends its own canvas to the page; `#screen` is a hidden 300x150 leftover of the
//     web template and is NOT the drawing surface. Measuring #screen is how this suite first
//     reported a false block.
//   * the drawing surface is 720x480 backing, ~366x244 CSS at this window width, and the pick is
//     visible: green pixels go 28 (pointer parked in the top-left corner) -> 118 (pointer on the
//     stack) with 1242 differing pixels between the two screenshots.
//   * the js backend's html page has no canvas element at all, so only wasm+html can carry a
//     visual claim.
import { strict as assert } from 'node:assert';
import { compare } from '../png.mjs';

const BUILD = { backend: 'wasm', target: 'html', extra: ['--cap=args'] };
const SEL = 'canvas:not(#screen)';

// The canvas is WebGL, so getImageData is not available on it; a compositor screenshot is the
// readback path, and these two counters are the whole assertion surface.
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

// A pointer move as the page sees it. The fractions are of the canvas's CSS box, and the numbers
// this suite reports are CSS pixels at the window width the runner uses (366x244 CSS for a 720x480
// backing store). A backing-store coordinate hardcoded here would land somewhere else at another
// window width and fail for a reason that has nothing to do with the physics.
const moveTo = (fx, fy) => `(() => {
  const c = document.querySelector(${JSON.stringify(SEL)});
  const r = c.getBoundingClientRect();
  const x = r.left + r.width * ${fx}, y = r.top + r.height * ${fy};
  const o = { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' };
  c.dispatchEvent(new PointerEvent('pointermove', o));
  c.dispatchEvent(new MouseEvent('mousemove', o));
  return [Math.round(x), Math.round(y)];
})()`;

export const name = 'physics play demo';

export const tests = [
  {
    name: 'the wasm+html build reaches its draw loop and draws the scene',
    async fn({ page, build }) {
      await page.goto(build('examples/game/physics_play.ruu', BUILD));
      await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
      await new Promise((r) => setTimeout(r, 1500));
      const box = await page.ev(`(() => { const c = document.querySelector(${JSON.stringify(SEL)});
        const r = c.getBoundingClientRect();
        return { w: c.width, h: c.height, css: Math.round(r.width), left: Math.round(r.left) }; })()`);
      assert.equal(box.w, 720, 'the canvas backing width is the program\'s');
      assert.equal(box.h, 480, 'the canvas backing height is the program\'s');
      assert.ok(box.css > 100, `the canvas is laid out and visible: ${box.css} CSS px wide`);
      const img = await page.screenshot({ selector: SEL });
      const { lit } = count(img);
      assert.ok(lit > 5000, `the scene is drawn: ${lit} lit pixels of ${img.width}x${img.height}`);
      const out = await page.ev(`((document.querySelector('#out') || {}).textContent || '')`);
      assert.ok(!/error|denied/i.test(out), `the page reports no runtime error: ${JSON.stringify(out.slice(0, 200))}`);
      const h = page.health();
      assert.deepEqual(h.errors, [], 'no uncaught errors');
      assert.deepEqual(h.consoleErrors, [], 'no console errors');
    },
  },
  {
    name: 'moving the pointer onto a body draws the pick ray and the hit cross',
    async fn({ page, build, shot }) {
      await page.goto(build('examples/game/physics_play.ruu', BUILD));
      await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
      await new Promise((r) => setTimeout(r, 1200));
      // Control: the pointer parked in the canvas's top-left corner picks nothing, so the only
      // green on screen is the player box. Same page, same frame budget, one variable moved.
      await page.ev(moveTo(0.02, 0.02));
      await new Promise((r) => setTimeout(r, 300));
      const before = await page.screenshot({ selector: SEL });
      const b0 = count(before);
      const at = await page.ev(moveTo(0.42, 0.55));
      await new Promise((r) => setTimeout(r, 400));
      const after = await page.screenshot({ selector: SEL });
      const a0 = count(after);
      await shot(after, 'pick-on-a-body');
      assert.ok(a0.green > b0.green + 40, `the pick drew green pixels: ${b0.green} with the pointer parked, ${a0.green} with it at ${JSON.stringify(at)}`);
      const d = compare(before, after);
      assert.ok(d.diff > 200, `the frames differ where the pick drew: ${d.diff} pixels differ, max channel delta ${d.max}`);
    },
  },
];
