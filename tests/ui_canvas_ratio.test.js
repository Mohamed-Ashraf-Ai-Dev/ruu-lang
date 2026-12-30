// THE WIDGETS CANVAS AT THE EDGE: its backing store is the logical size times the ratio.
//
// There are two canvas paths in this tree and for a while only one of them knew about the screen's
// device pixel ratio. compiler/backend/canvas_host.js composes it (#552: a bitmap is device-sized,
// the API takes a logical size, the host converts exactly once at the DOM edge). The other path is
// compiler/backend/ui_host.js's cv_create, which the `ui` widgets build on, and it set
// canvas.width = w and stopped. So a 320x200 widgets canvas was a 320x200 bitmap on a 3x phone,
// stretched by the browser to 960x600: soft at every ratio, wrong at none, which is why nothing
// failed and why it survived a whole ratio suite.
//
// WHY THE RATIO MATRIX COULD NOT SEE IT, and why this file asserts what it does. A ratio matrix
// catches a host that converts a number the wrong way at some ratio. A host that ignores the ratio
// entirely has no conversion to get wrong: it is consistently logical at 1, at 2 and at 3, so every
// pointer and drawing check agrees with itself. The only assertion that bites is the one nobody had
// written - the backing store is the logical size times the ratio - so that is the headline here,
// at 1, 2 and 3 (3 is the phone) and at 1.5 and 1.25 (a zoomed browser, a scaled Windows display:
// where a rounding assumption that held at 1 and 2 breaks).
//
// Two instruments, because the defect has two halves:
//   - the host itself, driven in node with a fake DOM: what cv_create sets, in what order, and that
//     the drawing calls still pass a program's numbers through untouched (the conversion lives in
//     the context's transform, once, not in every call).
//   - a real page in headless Chrome at each ratio: that the browser honours it - the backing store
//     it reports, and where a rectangle drawn at a logical coordinate actually lands in device
//     pixels. A backing store set without the transform composed would pass a size check and draw
//     the whole picture into the top-left corner, so the pixels are asserted too.
//
// RED-BEFORE: with cv_create's composition reverted to `c.width = w; c.height = h` (the CSS box
// kept, so only the ratio is missing), the backing-store checks here fail at 1.5, 1.25, 2 and 3 and
// the transform check fails at every ratio including 1, where the identity transform is still
// composed; the browser run is green at ratio 1 and red above it, and the pointer checks stay green
// at every ratio. That is the shape of the original defect - a host with no ratio to get wrong - and
// it is why the ratio matrix alone never saw it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { installUiHost } from '../compiler/backend/ui_host.js';
import { ALL_RATIOS, chromeArgsForRatio, ratioCases, ratioName } from './_render_ratios.mjs';
import { withPage, chromeBin, sleep } from './chrome_driver.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUU = join(root, 'bin', 'ruu.js');
const skip = !chromeBin && 'no chrome on this machine';

// ---- the host, in node: what cv_create sets, and in what order ----------------------------------

// A page with the one element installUiHost needs and a canvas element that records what is done to
// it. `events` is the order, because the composition has to come AFTER the size assignment: setting
// width or height resets a context's transform, so a transform composed first would be erased and
// the canvas would draw at a third of its size in the corner on a 3x phone.
function fakePage(dpr) {
  const events = [];
  const el = (tag) => {
    const node = {
      tag, style: {}, children: [], $listeners: {},
      appendChild(c) { this.children.push(c); return c; },
      addEventListener(name, f) { (this.$listeners[name] ??= []).push(f); },
      getBoundingClientRect: () => ({ left: 10, top: 20, width: 320, height: 200 }),
      clientWidth: 390,
    };
    node.$ctx = {
      canvas: node,
      calls: [],
      setTransform(...a) { events.push('setTransform'); this.calls.push(a); },
      fillRect(...a) { this.calls.push(a); },
      clearRect(...a) { this.calls.push(['clear', ...a]); },
    };
    node.getContext = () => node.$ctx;
    for (const side of ['width', 'height']) {
      let v = 0;
      Object.defineProperty(node, side, { get: () => v, set: (n) => { v = n; events.push(side); } });
    }
    return node;
  };
  const ui = el('div');
  const doc = { createElement: el, getElementById: (id) => (id === 'ui' ? ui : null) };
  const nodes = [null];
  const host = {
    err() {}, out() {},
    $nodes: nodes, $keep: (n) => nodes.push(n) - 1, $el: (h) => nodes[h],
  };
  const prev = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = dpr;
  const restore = () => { if (prev === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prev; };
  installUiHost(host, doc);
  return { host, events, restore };
}

for (const dpr of ALL_RATIOS) {
  test(ratioName('ui: cv_create makes a device-sized backing store and a logical CSS box', dpr), (t) => {
    const { host, events, restore } = fakePage(dpr);
    t.after(restore);
    const h = host.cv_create(320, 200);
    const c = host.$el(h);
    // THE ASSERTION THAT MATTERS. A widgets canvas at 320x200 logical on a 3x screen is a 960x600
    // bitmap; the CSS box stays 320x200 so the page still lays out in logical pixels.
    assert.equal(c.width, Math.round(320 * dpr), `backing store width at ratio ${dpr}`);
    assert.equal(c.height, Math.round(200 * dpr), `backing store height at ratio ${dpr}`);
    assert.equal(c.style.width, '320px', `CSS box width at ratio ${dpr}`);
    assert.equal(c.style.height, '200px', `CSS box height at ratio ${dpr}`);
    // The conversion is in the context, once, and composed after the resize that would have reset it.
    assert.deepEqual(c.$ctx.calls.at(-1), [dpr, 0, 0, dpr, 0, 0], `device transform at ratio ${dpr}`);
    assert.deepEqual(events.slice(-3), ['width', 'height', 'setTransform'],
      `the transform must be composed after the size assignment at ratio ${dpr} (events: ${events.join(',')})`);
  });
}

// The other half of the same rule: the drawing calls carry a program's numbers unchanged, because the
// context's transform is what scales them. A host that scaled coordinates itself would put the ratio
// in two places, and the next reader would not know which one to trust.
for (const dpr of ALL_RATIOS) {
  test(ratioName('ui: a drawing call passes logical numbers through untouched', dpr), (t) => {
    const { host, restore } = fakePage(dpr);
    t.after(restore);
    const h = host.cv_create(320, 200);
    const c = host.$el(h);
    host.cv_fill_rect(h, 10, 20, 30, 40);
    assert.deepEqual(c.$ctx.calls.at(-1), [10, 20, 30, 40], `fillRect at ratio ${dpr}`);
    host.cv_clear(h);
    assert.deepEqual(c.$ctx.calls.at(-1), ['clear', 0, 0, 320, 200],
      `clearRect takes the LOGICAL size at ratio ${dpr}, not the backing store`);
  });
}

// The pointer is the other crossing, and it must stay logical once the backing store is not: dividing
// by the backing store here would multiply the ratio into every hit test - a tap at logical 100
// arriving as 200 at ratio 2. It is asserted in the same file so the two crossings are read together.
for (const dpr of ALL_RATIOS) {
  test(ratioName('ui: a canvas tap arrives at the logical coordinate it was tapped at', dpr), (t) => {
    const { host, restore } = fakePage(dpr);
    t.after(restore);
    const h = host.cv_create(320, 200);
    const c = host.$el(h);
    host.cv_on_click(h, () => {});
    // The CSS box is the logical width (320) and starts at 10: a tap 50 CSS pixels in is logical 50.
    c.$listeners.click[0]({ clientX: 60, clientY: 45 });
    assert.equal(host.cv_click_x(h), 50, `x at ratio ${dpr}`);
    assert.equal(host.cv_click_y(h), 25, `y at ratio ${dpr}`);
  });
}

// ---- a real page in Chrome: the browser honours it -----------------------------------------------

// A page with one widgets canvas and one square drawn at a logical coordinate, so a probe can tell
// where the square actually landed in device pixels. The square is 16 logical pixels at (8, 8); the
// probes below sit 2 device pixels inside its edge and 3 outside it, which is what separates a
// composed transform from a missing one (a missing transform draws it at device 8..24 whatever the
// ratio is).
const FIXTURE = `extern "js" fn ui_append(parent: int32, child: int32);
extern "js" fn cv_create(w: int32, h: int32) -> int32;
extern "js" fn cv_fill_style(c: int32, css: string);
extern "js" fn cv_fill_rect(c: int32, x: float64, y: float64, w: float64, h: float64);
extern "js" fn cv_on_click(c: int32, f: fn());
extern "js" fn cv_click_x(c: int32) -> float64;
extern "js" fn cv_click_y(c: int32) -> float64;

fn main() {
  let c = cv_create(320, 200);
  ui_append(0, c);
  cv_fill_style(c, "#123456");
  cv_fill_rect(c, 8.0, 8.0, 16.0, 16.0);
  cv_on_click(c, || {
    print("tap {cv_click_x(c)} {cv_click_y(c)}");
  });
  print("ready");
}
`;

const dir = mkdtempSync(join(tmpdir(), 'ruu-ui-ratio-'));
test.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
let built = null;
const buildOnce = () => {
  if (built) return built;
  const f = join(dir, 'canvas_ratio.ruu');
  writeFileSync(f, FIXTURE);
  const out = join(dir, 'page');
  const r = spawnSync(process.execPath, [RUU, 'build', f, '--backend=js', '--target=html', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  built = `file://${join(out, 'program.html')}`;
  return built;
};

// Everything the page can be asked about its one canvas, read in the page: the backing store the
// browser reports, the CSS box it laid out, and the colour at four probe points computed from the
// ratio the PAGE reports (not the one this test asked for - a flag that did not take effect is a run
// at 1, and every check would pass it).
const PROBE = `(() => {
  const c = document.querySelector('#ui canvas');
  if (!c) return { error: 'no canvas on the page' };
  const b = c.getBoundingClientRect();
  const k = c.getContext('2d');
  const at = (x, y) => [...k.getImageData(Math.round(x), Math.round(y), 1, 1).data];
  const r = devicePixelRatio;
  return {
    dpr: r, w: c.width, h: c.height, cw: c.style.width, ch: c.style.height,
    boxW: b.width, boxH: b.height,
    inside: at(8 * r + 2, 8 * r + 2),
    left: at(8 * r - 3, 8 * r + 2),
    right: at(24 * r + 3, 8 * r + 2),
    above: at(8 * r + 2, 8 * r - 3),
  };
})()`;

const INK = [0x12, 0x34, 0x56, 255];
const CLEAR = [0, 0, 0, 0];

for (const { dpr, name } of ratioCases('ui: a widgets canvas is device-sized and draws in logical units')) {
  test(name, { skip, timeout: 120000 }, async () => {
    const url = buildOnce();
    // The ratio comes from the browser's own flag, not from Emulation.setDeviceMetricsOverride: that
    // call takes a whole number on this build, so 1.5 would silently arrive as 2 (see chrome_driver).
    await withPage(url, async (p) => {
      await sleep(400);
      const out = await p.text('#out');
      assert.match(out, /^ready$/m, `the page must have run: ${JSON.stringify(out)}`);
      const s = await p.ev(PROBE);
      assert.equal(s.error, undefined, s.error);
      // The ratio the page ACTUALLY ran at, before any size is read.
      assert.equal(s.dpr, dpr, `the page must have run at ratio ${dpr}, and it says ${s.dpr}`);
      // THE ASSERTION THAT MATTERS: the backing store is the logical size times the ratio.
      assert.equal(s.w, Math.round(320 * dpr), `backing store width at ratio ${dpr}`);
      assert.equal(s.h, Math.round(200 * dpr), `backing store height at ratio ${dpr}`);
      assert.equal(s.cw, '320px', `the CSS box is the logical width at ratio ${dpr}`);
      assert.equal(s.ch, '200px', `the CSS box is the logical height at ratio ${dpr}`);
      assert.equal(s.boxW, 320, `the page lays the canvas out at its logical width at ratio ${dpr}`);
      // And the pixels, so a backing store set without the transform composed is caught: the square
      // is at logical (8, 8)..(24, 24), which is device (8r, 8r)..(24r, 24r).
      assert.deepEqual(s.inside, INK, `the square fills the device pixel inside its edge at ratio ${dpr}`);
      assert.deepEqual(s.left, CLEAR, `nothing is drawn left of the square at ratio ${dpr}`);
      assert.deepEqual(s.right, CLEAR, `nothing is drawn right of the square at ratio ${dpr}`);
      assert.deepEqual(s.above, CLEAR, `nothing is drawn above the square at ratio ${dpr}`);
      // And the pointer, in logical units: a tap 60 CSS pixels left of centre and 20 below it is
      // logical (100, 120) - the same numbers at every ratio.
      await p.tap('#ui canvas', -60, 20);
      const tap = /tap (-?[\d.]+) (-?[\d.]+)/.exec(await p.text('#out'));
      assert.ok(tap, `the page must print the tap it read: ${JSON.stringify(await p.text('#out'))}`);
      assert.ok(Math.abs(Number(tap[1]) - 100) <= 0.51, `tap x at ratio ${dpr} was ${tap[1]}, expected 100`);
      assert.ok(Math.abs(Number(tap[2]) - 120) <= 0.51, `tap y at ratio ${dpr} was ${tap[2]}, expected 120`);
      assert.deepEqual(p.errors, []);
    }, { emulate: false, args: [...chromeArgsForRatio(dpr, ['--disable-gpu']), '--window-size=390,800'] });
  });
}
