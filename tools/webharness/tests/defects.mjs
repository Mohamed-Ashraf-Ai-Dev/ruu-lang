// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Adversarial checks on the web paths that exist today (compiler/backend/ui_host.js and
// compiler/backend/wasm_html.js). Each test states the behaviour a website needs; a test
// marked xfail reproduces a defect that is still open, and turns XPASS when it is fixed.
//
// Run just this file:  node tools/webharness/runner.mjs defects
import { strict as assert } from 'node:assert';

export const name = 'web defects (ui_host.js, wasm_html.js)';

const RED_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC';

export const tests = [
  {
    name: 'ui_width() gives a usable width before anything is appended',
    fn: async ({ page, build, artifacts }) => {
      const { writeFileSync } = await import('node:fs');
      const src = `${artifacts}/width.ruu`;
      writeFileSync(src, `extern "js" fn ui_width() -> float64;
extern "js" fn ui_create(tag: string) -> int32;
extern "js" fn ui_append(parent: int32, child: int32);
extern "js" fn ui_log(s: string);
fn main() {
  let before = ui_width();
  let d = ui_create("div");
  ui_append(0, d);
  let after = ui_width();
  ui_log("before={before} after={after}");
}
`);
      await page.goto(build(src));
      await page.waitForText('#out', 'before=');
      const text = await page.text('#out');
      const m = /before=([-\d.]+) after=([-\d.]+)/.exec(text);
      assert.ok(m, `page output was ${JSON.stringify(text)}`);
      assert.ok(Number(m[1]) > 100, `ui_width() before any append returned ${m[1]}, so a canvas created first is 0 wide`);
    },
  },
  {
    name: 'cv_draw_image draws synchronously enough to be cleared, and reports when it is done',
    fn: async ({ page, build, artifacts }) => {
      const { writeFileSync } = await import('node:fs');
      const src = `${artifacts}/image.ruu`;
      writeFileSync(src, `extern "js" fn ui_create(tag: string) -> int32;
extern "js" fn ui_append(parent: int32, child: int32);
extern "js" fn cv_create(w: int32, h: int32) -> int32;
extern "js" fn cv_clear(c: int32);
extern "js" fn cv_draw_image(c: int32, url: string, x: float64, y: float64, w: float64, h: float64);
fn main() {
  let c = cv_create(20, 20);
  ui_append(0, c);
  cv_clear(c);
  cv_draw_image(c, "${RED_PNG}", 0.0, 0.0, 10.0, 10.0);
  cv_clear(c);
}
`);
      await page.goto(build(src));
      await page.waitFor("document.querySelector('canvas') !== null");
      await new Promise((r) => setTimeout(r, 600));
      const px = await page.canvasPixel('canvas', 5, 5);
      assert.equal(px[3], 0, 'the image must not appear after a cv_clear that came later');
    },
  },
  {
    name: 'cv_draw_image keeps call order: an image drawn before a rect shows under it, and the done callback runs',
    fn: async ({ page, build, artifacts }) => {
      const { writeFileSync } = await import('node:fs');
      const src = `${artifacts}/image_order.ruu`;
      writeFileSync(src, `extern "js" fn ui_append(parent: int32, child: int32);
extern "js" fn ui_log(s: string);
extern "js" fn cv_create(w: int32, h: int32) -> int32;
extern "js" fn cv_fill_style(c: int32, css: string);
extern "js" fn cv_fill_rect(c: int32, x: float64, y: float64, w: float64, h: float64);
extern "js" fn cv_draw_image_then(c: int32, url: string, x: float64, y: float64, w: float64, h: float64, f: fn());
fn main() {
  let c = cv_create(20, 20);
  ui_append(0, c);
  cv_draw_image_then(c, "${RED_PNG}", 0.0, 0.0, 10.0, 10.0, || { ui_log("drawn"); });
  cv_fill_style(c, "#0000ff");
  cv_fill_rect(c, 5.0, 5.0, 10.0, 10.0);
  cv_draw_image_then(c, "${RED_PNG}", 12.0, 0.0, 6.0, 6.0, || { ui_log("again"); });
}
`);
      await page.goto(build(src));
      await page.waitForText('#out', 'again');
      assert.match(await page.text('#out'), /drawn[\s\S]*again/);
      const under = await page.canvasPixel('canvas', 2, 2);
      assert.ok(under[0] > 200 && under[2] < 60 && under[3] > 100, `image pixel was ${under}`);
      const over = await page.canvasPixel('canvas', 8, 8);
      assert.ok(over[2] > 200 && over[0] < 60, `the later rect must be on top of the image, got ${over}`);
      const second = await page.canvasPixel('canvas', 14, 2);
      assert.ok(second[0] > 200, `the second image was not drawn: ${second}`);
    },
  },
  {
    name: 'a program that uses only the js interop host functions starts by itself',
    // AUTO-1 was real when the four m1 deltas were merged by taking web's html.js: it dropped
    // installJsHost and the js_ sniff, so every examples/js program opened with a Run button.
    // The merged html.js now installs all four hosts and sniffs all four prefixes; this test
    // fails again if a rebase loses one.
    fn: async ({ page, build }) => {
      await page.goto(build('examples/js/interop_test.ruu'));
      await page.waitForText('#status', 'exit code', { timeout: 8000 });
      assert.equal(await page.ev("document.getElementById('inputs').hidden"), true, 'a page-building program hides the stdin boxes and starts itself');
    },
  },
  {
    name: 'a handle to a removed element reports an error instead of silently changing nothing',
    fn: async ({ page, build, artifacts }) => {
      const { writeFileSync } = await import('node:fs');
      const src = `${artifacts}/stale.ruu`;
      writeFileSync(src, `extern "js" fn ui_create(tag: string) -> int32;
extern "js" fn ui_append(parent: int32, child: int32);
extern "js" fn ui_set_text(h: int32, s: string);
extern "js" fn ui_clear(h: int32);
fn main() {
  let p = ui_create("div");
  ui_append(0, p);
  let c = ui_create("span");
  ui_set_text(c, "a");
  ui_append(p, c);
  ui_clear(p);
  ui_set_text(c, "b");
  print("done");
}
`);
      await page.goto(build(src));
      await page.waitForText('#out', 'done');
      const out = await page.text('#out');
      assert.match(out, /no element|detached|removed|stale/, 'writing to a handle whose element was removed must be reported');
    },
  },
  {
    name: 'an app page has no developer chrome: no empty output box, no title block',
    fn: async ({ page, build, artifacts }) => {
      const { writeFileSync } = await import('node:fs');
      const src = `${artifacts}/silent.ruu`;
      writeFileSync(src, `extern "js" fn ui_create(tag: string) -> int32;
extern "js" fn ui_append(parent: int32, child: int32);
extern "js" fn ui_set_text(h: int32, s: string);
fn main() {
  let p = ui_create("p");
  ui_set_text(p, "a quiet page");
  ui_append(0, p);
}
`);
      await page.goto(build(src));
      await page.waitForText('#ui', 'a quiet page');
      assert.equal(await page.ev("document.getElementById('out').clientHeight"), 0, 'the output box takes no room when the program printed nothing');
    },
  },
  {
    name: 'keyboard events do not scroll the page under a wasm app',
    fn: async ({ page, build }) => {
      await page.goto(build('examples/gfx/gfx_app.ruu', { backend: 'wasm' }), { waitMs: 30000 });
      await page.waitFor("document.getElementById('screen').hidden === false", { timeout: 20000 });
      await page.setViewport({ width: 390, height: 360 });
      await page.ev('window.scrollTo(0, 0)');
      await page.key('ArrowDown', { keyCode: 40 });
      await page.key('ArrowDown', { keyCode: 40 });
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(await page.ev('window.scrollY'), 0, 'arrow keys scrolled the page');
    },
  },
  {
    name: 'a wasm app that exports resize() gets the screen area in device pixels and follows window changes',
    fn: async ({ page, build, shot }) => {
      await page.goto(build('examples/gfx/native_app.ruu', { backend: 'wasm' }), { waitMs: 30000 });
      await page.waitFor("document.getElementById('screen').hidden === false", { timeout: 20000 });
      const read = () => page.ev(`(() => { const c = document.getElementById('screen'); const b = c.getBoundingClientRect();
        return { cw: c.width, fb: +c.dataset.fbWidth, cssW: b.width, dpr: devicePixelRatio }; })()`);
      let r = await read();
      assert.equal(r.fb, r.cw, 'one framebuffer pixel per canvas pixel');
      assert.ok(Math.abs(r.cw - Math.round(r.cssW * r.dpr)) <= 0, `canvas ${r.cw}px vs screen area ${Math.round(r.cssW * r.dpr)} device px`);
      assert.ok(r.cw > 600, `expected a native-size framebuffer at dpr ${r.dpr}, got ${r.cw}`);
      await shot(await page.screenshot({ selector: '#screen' }), 'native-app');
      await page.setViewport({ width: 600, height: 700, dpr: 1 });
      await page.waitFor(`document.getElementById('screen').width !== ${r.cw}`, { timeout: 5000 });
      r = await read();
      assert.equal(r.fb, r.cw);
      assert.ok(Math.abs(r.cw - Math.round(r.cssW * r.dpr)) <= 0, `after resize: canvas ${r.cw}px vs ${Math.round(r.cssW * r.dpr)}`);
      assert.deepEqual(page.health().errors, []);
    },
  },
  {
    name: 'a wasm app can draw at the screen resolution instead of a fixed framebuffer',
    fn: async ({ page, build }) => {
      await page.goto(build('examples/gfx/gfx_app.ruu', { backend: 'wasm' }), { waitMs: 30000 });
      await page.waitFor("document.getElementById('screen').hidden === false", { timeout: 20000 });
      const r = await page.ev(`(() => { const c = document.getElementById('screen'); const b = c.getBoundingClientRect();
        return { cw: c.width, cssW: b.width, dpr: devicePixelRatio }; })()`);
      assert.equal(r.cw, Math.round(r.cssW * r.dpr), `framebuffer is ${r.cw}px but the screen area is ${Math.round(r.cssW * r.dpr)} device px`);
    },
  },
];
