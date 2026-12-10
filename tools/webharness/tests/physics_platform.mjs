// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The platformer room in a real browser, on the wasm+html target: the path where the gl host
// functions exist. tests/game/physics_platform.ruu asserts the controller's numbers headlessly;
// this is the only place that can prove the room was drawn and that a held key moves the character
// and a wall stops it.
//
// Measured 2026-12-08 on a3e278b, headless Chrome, wasm+html, --cap=args: canvas 720x480 backing,
// the room drawn, holding ArrowRight moves the character's green pixels right, and holding it into
// the thin wall stops them. Without --cap=args the page reports os::args os::denied and exits 1
// before drawing, so the build passes the capability.
import { strict as assert } from 'node:assert';
import { compare } from '../png.mjs';

const BUILD = { backend: 'wasm', target: 'html', extra: ['--cap=args'] };
const SEL = 'canvas:not(#screen)';

// The character is the only thing drawn in green (0.3, 1.0, 0.5); its centroid is where it is.
const green = (img) => {
  let n = 0, sx = 0, sy = 0, lit = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2], a = img.data[i + 3];
    if (a <= 8) continue;
    if ((r + g + b) / 3 > 30) lit++;
    if (g > 150 && r < 140 && b < 170) { n++; sx += (i / 4) % img.width; sy += Math.floor((i / 4) / img.width); }
  }
  return { n, cx: n ? sx / n : -1, cy: n ? sy / n : -1, lit };
};

const key = (type, code) => `(() => {
  const o = { code: ${JSON.stringify(code)}, key: ${JSON.stringify(code)}, bubbles: true, cancelable: true };
  window.dispatchEvent(new KeyboardEvent(${JSON.stringify(type)}, o));
  document.dispatchEvent(new KeyboardEvent(${JSON.stringify(type)}, o));
  return true;
})()`;

// A key event with the code and the character separate, which the space bar needs: its `key` is a
// space character, and a runtime that looks a key up by character never sees "Space".
const key2 = (type, code, ch) => '(() => { const o = { code: ' + JSON.stringify(code) +
  ', key: ' + JSON.stringify(ch) + ', bubbles: true, cancelable: true };' +
  ' window.dispatchEvent(new KeyboardEvent(' + JSON.stringify(type) + ', o));' +
  ' document.dispatchEvent(new KeyboardEvent(' + JSON.stringify(type) + ', o)); return true; })()';

const holdSpace = async (page, ms) => {
  await page.ev(key2('keydown', 'Space', ' '));
  await new Promise((r) => setTimeout(r, ms));
  await page.ev(key2('keyup', 'Space', ' '));
  await new Promise((r) => setTimeout(r, 120));
};

const hold = async (page, code, ms) => {
  await page.ev(key('keydown', code));
  await new Promise((r) => setTimeout(r, ms));
  await page.ev(key('keyup', code));
  await new Promise((r) => setTimeout(r, 120));
};

export const name = 'physics platform demo';

export const tests = [
  {
    name: 'the platformer draws on wasm+html, a held key walks the character right, and the wall stops it',
    async fn({ page, build, shot }) {
      await page.goto(build('examples/game/physics_platform.ruu', BUILD));
      await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
      await new Promise((r) => setTimeout(r, 1200));
      const box = await page.ev(`(() => { const c = document.querySelector(${JSON.stringify(SEL)});
        const r = c.getBoundingClientRect();
        return { w: c.width, h: c.height, css: Math.round(r.width) }; })()`);
      assert.equal(box.w, 720, 'canvas backing width');
      assert.equal(box.h, 480, 'canvas backing height');
      assert.ok(box.css > 100, `the canvas is laid out: ${box.css} CSS px wide`);

      const start = await page.screenshot({ selector: SEL });
      const s0 = green(start);
      assert.ok(s0.lit > 1000, `the room is drawn: ${s0.lit} lit pixels`);
      assert.ok(s0.n > 40, `the character is drawn in green: ${s0.n} green pixels`);

      // Walk right for 900 ms at 180 units/s: about 162 world units, which is backing pixels 1:1.
      await hold(page, 'ArrowRight', 900);
      const walked = await page.screenshot({ selector: SEL });
      const s1 = green(walked);
      await shot(walked, 'walked-right');
      assert.ok(s1.cx - s0.cx > 80, `the character moved right: green centroid ${Math.round(s0.cx)} -> ${Math.round(s1.cx)}`);
      const d = compare(start, walked);
      assert.ok(d.diff > 500, `the frames differ where the character moved: ${d.diff} pixels`);

      // Keep holding into the thin wall at x 500: the character's centre stops at 488, so the
      // centroid must stop moving even though the key is still down.
      await hold(page, 'ArrowRight', 2500);
      const atWall = await page.screenshot({ selector: SEL });
      await hold(page, 'ArrowRight', 1200);
      const stillAtWall = await page.screenshot({ selector: SEL });
      const s2 = green(atWall), s3 = green(stillAtWall);
      await shot(stillAtWall, 'stopped-at-the-wall');
      assert.ok(Math.abs(s3.cx - s2.cx) < 3, `the wall stops the character: centroid ${Math.round(s2.cx)} then ${Math.round(s3.cx)} while the key is still held`);
      // The thin wall's face is at world x 500 and the radius is 12, so the character's centre stops
      // at 488 and its centroid sits just left of it. A character that passed through the wall, or
      // one that stopped early, misses this window.
      assert.ok(s3.cx > 470 && s3.cx < 505, `it stopped at the thin wall, not somewhere else: centroid ${Math.round(s3.cx)} of 720`);

      const out = await page.ev(`((document.querySelector('#out') || {}).textContent || '')`);
      assert.ok(!/error|denied/i.test(out), `the page reports no runtime error: ${JSON.stringify(out.slice(0, 200))}`);
      const h = page.health();
      assert.deepEqual(h.errors, [], 'no uncaught errors');
      assert.deepEqual(h.consoleErrors, [], 'no console errors');
    },
  },

  {
    name: 'the gentle ramp is climbed: the character rises while the key is held, then comes back down',
    async fn({ page, build, shot }) {
      await page.goto(build('examples/game/physics_platform.ruu', BUILD));
      await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
      await new Promise((r) => setTimeout(r, 1200));
      const start = green(await page.screenshot({ selector: SEL }));
      assert.ok(start.cy > 0, `the character is drawn: centroid ${Math.round(start.cx)},${Math.round(start.cy)}`);
      // Walk right for 1.6 s in samples: the ramp is 200 units long and 69 units high, so a
      // character that climbs it has a centroid at least 40 backing pixels above where it started.
      await page.ev(key('keydown', 'ArrowRight'));
      let minY = 1e9, atY = 0, peak = null;
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const img = await page.screenshot({ selector: SEL });
        const g = green(img);
        if (g.cy > 0 && g.cy < minY) { minY = g.cy; atY = g.cx; peak = img; }
      }
      await page.ev(key('keyup', 'ArrowRight'));
      await new Promise((r) => setTimeout(r, 600));
      const afterImg = await page.screenshot({ selector: SEL });
      const after = green(afterImg);
      if (peak) await shot(peak, 'top-of-the-ramp');
      assert.ok(start.cy - minY > 40, `the ramp lifted the character: centroid y ${Math.round(start.cy)} at rest, ${Math.round(minY)} at the top, at x ${Math.round(atY)}`);
      assert.ok(after.cy > minY + 20, `and it came back down off the top: centroid y ${Math.round(after.cy)} after the key was released`);
      const h = page.health();
      assert.deepEqual(h.errors, [], 'no uncaught errors');
      assert.deepEqual(h.consoleErrors, [], 'no console errors');
    },
  },
  {
    // The one-way platform is placed over the spawn on purpose, 35 units above the floor: a jump in
    // place goes up through it and lands on it with no horizontal movement, so the test does not have
    // to guess at a jump timing or walk the character into a spot the ramp and the dash wall make
    // awkward. The spawn is on the platform, not a scripted teleport, which is the same reason the
    // module exposes the drop as a different move: the game decides, the keys drive it.
    name: 'the one-way platform is landed on from below and dropped through with S',
    async fn({ page, build, shot }) {
      await page.goto(build('examples/game/physics_platform.ruu', BUILD));
      await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
      await new Promise((r) => setTimeout(r, 1200));
      const before = green(await page.screenshot({ selector: SEL }));
      assert.ok(before.n > 20, `the character is drawn: ${before.n} green pixels`);
      await hold(page, 'ArrowUp', 320);
      await new Promise((r) => setTimeout(r, 1400));
      const onImg = await page.screenshot({ selector: SEL });
      const on = green(onImg);
      assert.ok(on.cy < before.cy - 20,
        `the jump went up through the platform and landed on it: y ${on.cy.toFixed(1)} vs ${before.cy.toFixed(1)}`);
      await shot(onImg, 'standing-on-the-one-way-platform');
      await hold(page, 'KeyS', 900);
      await new Promise((r) => setTimeout(r, 1400));
      const afterImg = await page.screenshot({ selector: SEL });
      const after = green(afterImg);
      assert.ok(Math.abs(after.cy - before.cy) < 8,
        `S dropped it back through to the floor: y ${after.cy.toFixed(1)} vs ${before.cy.toFixed(1)}`);
      await shot(afterImg, 'dropped-through-the-one-way-platform');
    },
  },
];


