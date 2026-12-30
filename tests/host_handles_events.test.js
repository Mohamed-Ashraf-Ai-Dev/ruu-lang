// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// js host: handles are never reused, so running out reports an error instead of wrapping around
// to ids that may still be live. canvas host: key events (no pointer position) report x = y = 0
// instead of NaN.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installJsHost } from '../compiler/backend/js_host.js';
import { installCanvasHost } from '../compiler/backend/canvas_host.js';
import { RATIOS, ratioName } from './_render_ratios.mjs';

const mkHost = () => ({ err() {}, out() {} });

test('js host: exhausting handle ids is an error and ids are never reused', () => {
  const host = mkHost();
  installJsHost(host, {}, { handleLimit: 8 });          // first free id is 4, so 4..7 are available
  const ids = [host.js_num(1), host.js_num(2), host.js_num(3), host.js_num(4)];
  assert.deepEqual(ids, [4, 5, 6, 7]);
  assert.equal(host.js_num(5), -1);
  assert.match(host.js_last_error(), /out of handles/);
  assert.equal(host.js_num(6), -1);                       // still exhausted, never wraps to 4
  assert.equal(host.js_to_num(4), 1);                     // the live handles keep their own values
  assert.equal(host.js_to_num(7), 4);
});

test('js host: default limit leaves normal use untouched', () => {
  const host = mkHost();
  installJsHost(host, {});
  const a = host.js_str('x'), b = host.js_str('y');
  assert.ok(a >= 4 && b === a + 1);
  assert.equal(host.js_to_str(a), 'x');
});

// THE RATIO IS THE SUBJECT HERE, because the host composes it and the event path has to agree with the
// drawing path about which unit a program is in. The program lays out in logical pixels; the host
// multiplies for the backing store. So the transform has to carry the ratio, and a coordinate the
// program reads back has to be in the same unit it draws in.
//
// WHAT THIS COULD NOT SEE ABOVE RATIO 1, and it was a defect rather than a property of the test: the
// pointer position was computed as `(clientX - left) * (canvas.width / rect.width)` with
// `canvas.width` the BACKING STORE, so the number the program read was in device pixels while the
// number it drew with was logical - at ratio 2 a tap at logical 100 arrived as 200. Found by running
// this test at 2. The canvas-units change fixed the hand-out, so the pointer assertion now runs at
// every ratio instead of at ratio 1 only, and a regression turns this file red at 2 and 3.
for (const dpr of RATIOS) {
  test(ratioName('canvas host: key events give finite coordinates; pointer events keep theirs', dpr), () => {
    const nodes = [null];
    const listeners = {};
    // A canvas answers getContext; the host composes the device ratio onto it after sizing.
    const transforms = [];
    const canvas = {
      width: 200, height: 100, style: {},
      getContext: () => ({ setTransform: (...a) => transforms.push(a) }),
      getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 50 }),
      addEventListener: (name, f) => { listeners[name] = f; },
    };
    const doc = { createElement: () => canvas, addEventListener: (name, f) => { listeners['doc:' + name] = f; } };
    const host = { err() {}, $nodes: nodes, $keep: (n) => nodes.push(n) - 1, $el: (h) => nodes[h] };
    const prev = globalThis.devicePixelRatio;
    globalThis.devicePixelRatio = dpr;
    let c;
    try {
      installCanvasHost(host, doc);
      c = host.c2d_create(200, 100);
    } finally {
      if (prev === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prev;
    }
    // The ratio is composed at creation, once, and node has no devicePixelRatio of its own: the value
    // above is the screen this run is pretending to be.
    assert.deepEqual(transforms, [[dpr, 0, 0, dpr, 0, 0]], `the context carries ratio ${dpr}`);
    let fired = 0;
    host.c2d_on(c, 'keydown', () => { fired++; });
    host.c2d_on(c, 'mousemove', () => { fired++; });
    listeners['doc:keydown']({ key: 'a', code: 'KeyA', shiftKey: true });
    assert.equal(fired, 1);
    // A key event has no position: it reports 0 rather than NaN, and that is ratio-free.
    assert.equal(host.c2d_ev_num(c, 'x'), 0);
    assert.equal(host.c2d_ev_num(c, 'y'), 0);
    assert.equal(host.c2d_ev_str(c, 'key'), 'a');
    listeners.mousemove({ clientX: 60, clientY: 45, button: 0 });
    // 50 CSS pixels into a canvas whose box is 100 wide over a backing store of 200: the program drew
    // in LOGICAL units, so it reads 100 and 50 at every ratio. This assertion used to run at ratio 1
    // only, where device and logical are equal, because the pointer arrived in device pixels; the
    // canvas-units change made the hand-out logical, so the assertion is now made at every ratio in
    // the matrix rather than excused above 1.
    assert.equal(host.c2d_ev_num(c, 'x'), 100, `the pointer x is logical at ratio ${dpr}`);
    assert.equal(host.c2d_ev_num(c, 'y'), 50, `the pointer y is logical at ratio ${dpr}`);
  });
}
