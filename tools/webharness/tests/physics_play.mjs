// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The playable physics demo's windowed path, in a real browser, on the wasm+html target. The
// headless path is asserted in tests/game_physics.test.js on the interpreter and js; nothing there
// can prove a pixel was drawn, which is what this suite is for.
//
// Measured 2026-12-08 on a3e278b + the demo commit, headless Chrome:
//   * built without --cap=args, the page runs and reports
//     `physics_play.ruu:194:14: runtime error [std] os::args: os::args needs the capability:
//      this binary was built without the capability: rebuild with --cap=args (os::denied)` and
//     exits 1, so the canvas is never created.
//   * built WITH --cap=args, the page loads clean (no uncaught errors, no console errors, no
//     failed requests) but #screen stays at its default 300x150 and hidden, and #out stays empty:
//     the program neither draws nor reports. That is the open block, so both tests are xfail.
//   * the js backend's html page has no canvas element at all (0 occurrences of id="screen"), so
//     the js target cannot be pixel-inspected this way.
// When the wasm+html path reaches its draw loop, these flip to XPASS and the flag comes off.
import { strict as assert } from 'node:assert';

const BUILD = { backend: 'wasm', target: 'html', extra: ['--cap=args'] };

const readScreen = `(() => {
  const c = document.querySelector('#screen');
  if (!c) return { present: false };
  return { present: true, w: c.width, h: c.height, hidden: c.hasAttribute('hidden'),
           out: (document.querySelector('#out') || {}).textContent || '' };
})()`;

export const name = 'physics play demo';

export const tests = [
  {
    name: 'the wasm+html build reaches its draw loop and the canvas is sized by the program',
    xfail: 'the wasm+html page of a gl program never leaves 300x150 hidden, with a clean console',
    async fn({ page, build }) {
      await page.goto(build('examples/game/physics_play.ruu', BUILD));
      await page.waitFor("document.querySelector('#screen')");
      await new Promise((r) => setTimeout(r, 2000));
      const s = await page.ev(readScreen);
      assert.equal(s.present, true, 'a #screen canvas exists');
      assert.equal(s.w, 720, `canvas width (out: ${JSON.stringify(s.out.slice(0, 200))})`);
      assert.equal(s.h, 480, 'canvas height');
      assert.equal(s.hidden, false, 'the canvas is shown');
      const h = page.health();
      assert.deepEqual(h.errors, [], 'no uncaught errors');
      assert.deepEqual(h.consoleErrors, [], 'no console errors');
    },
  },
];
