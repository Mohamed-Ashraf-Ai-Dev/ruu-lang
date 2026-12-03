// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The existing UI demo on the js backend with --target=html: the baseline the rest of the
// web work is measured against. Builds examples/ui/ui_demo.ruu, opens it in Chrome, taps and
// types for real, and checks the DOM, the canvas pixels and the page's error state.
import { strict as assert } from 'node:assert';

export const name = 'ui demo (js backend, html target)';

export const tests = [
  {
    name: 'builds and starts by itself, with no page errors',
    fn: async ({ page, build }) => {
      const url = build('examples/ui/ui_demo.ruu');
      await page.goto(url);
      await page.waitForText('#status', 'exit code');
      assert.equal(await page.ev("document.getElementById('inputs').hidden"), true, 'a ui program hides the stdin boxes');
      assert.equal(await page.ev("document.getElementById('run').textContent"), 'Restart');
      assert.equal(await page.text('#status'), 'exit code 0');
      assert.deepEqual(await page.ev("[...document.querySelectorAll('#ui p')].map((x) => x.textContent)"),
        ['Taps: 0', 'Type your name:', 'Tap the canvas:']);
      const h = page.health();
      assert.deepEqual(h.errors, [], 'no uncaught errors');
      assert.deepEqual(h.consoleErrors, [], 'no console errors');
    },
  },
  {
    name: 'a real tap increments and reset clears',
    fn: async ({ page, build }) => {
      await page.goto(build('examples/ui/ui_demo.ruu'));
      await page.waitForText('#status', 'exit code');
      for (let i = 0; i < 3; i++) await page.click('#ui button:nth-of-type(1)');
      assert.equal(await page.text('#ui p'), 'Taps: 3');
      await page.click('#ui button:nth-of-type(2)');
      assert.equal(await page.text('#ui p'), 'Taps: 0');
    },
  },
  {
    name: 'typing into the input runs the handler with the whole value',
    fn: async ({ page, build }) => {
      await page.goto(build('examples/ui/ui_demo.ruu'));
      await page.waitForText('#status', 'exit code');
      await page.type('#ui input', 'Mo');
      assert.equal(await page.ev("document.querySelectorAll('#ui p')[1].textContent"), 'Hello, Mo!');
      // Back to empty: the demo restores the prompt.
      await page.ev("document.querySelector('#ui input').value = ''; document.querySelector('#ui input').dispatchEvent(new Event('input', {bubbles: true}))");
      assert.equal(await page.ev("document.querySelectorAll('#ui p')[1].textContent"), 'Type your name:');
    },
  },
  {
    name: 'a canvas tap drops a dot at the tapped spot (mouse and touch)',
    fn: async ({ page, build, shot }) => {
      await page.goto(build('examples/ui/ui_demo.ruu'));
      await page.waitForText('#status', 'exit code');
      const before = await page.canvasStats('#ui canvas');
      assert.equal(before.lit > 0, true, 'the header strip is drawn');
      await page.click('#ui canvas', { dx: -60, dy: 20 });
      const afterMouse = await page.canvasStats('#ui canvas');
      assert.notEqual(afterMouse.hash, before.hash, 'the mouse tap changed the canvas');
      assert.equal(await page.ev("document.querySelectorAll('#ui p')[0].textContent"), 'Taps: 0', 'the canvas tap does not touch the counter');
      // The dot is tomato (#ff6347) where the tap landed: canvas is 320x200, the box is
      // scaled to the page width, so read the pixel through the canvas transform.
      const px = await page.ev(`(() => { const c = document.querySelector('#ui canvas'); const r = c.getBoundingClientRect();
        const x = Math.round((r.width / 2 - 60) * c.width / r.width), y = Math.round((r.height / 2 + 20) * c.height / r.height);
        return [...c.getContext('2d').getImageData(x, y, 1, 1).data]; })()`);
      assert.deepEqual(px, [255, 99, 71, 255], 'tomato dot under the tap');
      await page.touch('#ui canvas', { dx: 40, dy: -30 });
      const afterTouch = await page.canvasStats('#ui canvas');
      assert.notEqual(afterTouch.hash, afterMouse.hash, 'the touch tap drew another dot');
      await shot(await page.screenshot({ selector: '#ui' }), 'ui-demo-canvas');
    },
  },
  {
    name: 'Clear empties the canvas back to the header only',
    fn: async ({ page, build }) => {
      await page.goto(build('examples/ui/ui_demo.ruu'));
      await page.waitForText('#status', 'exit code');
      const empty = await page.canvasStats('#ui canvas');
      await page.click('#ui canvas', { dx: 10, dy: 10 });
      await page.click('#ui canvas', { dx: 20, dy: 30 });
      const dirty = await page.canvasStats('#ui canvas');
      assert.notEqual(dirty.lit, empty.lit);
      await page.clickText('#ui button', 'Clear');
      const cleared = await page.canvasStats('#ui canvas');
      assert.equal(cleared.lit, empty.lit, 'clearing removes the dots and the label is back to dots: 0');
    },
  },
  {
    name: 'a handler that traps is reported on the page and the page keeps working',
    fn: async ({ page, build, artifacts }) => {
      const src = `${artifacts}/trap.ruu`;
      const { writeFileSync } = await import('node:fs');
      writeFileSync(src, `extern "js" fn ui_create(tag: string) -> int32;
extern "js" fn ui_append(parent: int32, child: int32);
extern "js" fn ui_set_text(h: int32, s: string);
extern "js" fn ui_on_click(h: int32, f: fn());
fn main() {
  let b = ui_create("button");
  ui_set_text(b, "boom");
  ui_append(0, b);
  let v: Vec<int64> = Vec::new();
  ui_on_click(b, || { print("{v[3]}"); });
  let c = ui_create("button");
  ui_set_text(c, "fine");
  ui_append(0, c);
  ui_on_click(c, || { print("still alive"); });
}
`);
      await page.goto(build(src));
      await page.waitForText('#status', 'exit code');
      await page.click('#ui button:nth-of-type(1)');
      await page.waitForText('#out', 'out of bounds');
      await page.click('#ui button:nth-of-type(2)');
      await page.waitForText('#out', 'still alive');
    },
  },
];
