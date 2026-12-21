// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// js host: handles are never reused, so running out reports an error instead of wrapping around
// to ids that may still be live. canvas host: key events (no pointer position) report x = y = 0
// instead of NaN.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installJsHost } from '../compiler/backend/js_host.js';
import { installCanvasHost } from '../compiler/backend/canvas_host.js';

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

test('canvas host: key events give finite coordinates; pointer events keep theirs', () => {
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
  installCanvasHost(host, doc);
  const c = host.c2d_create(200, 100);
  // The ratio is composed at creation, once, at 1 here because node has no devicePixelRatio.
  assert.deepEqual(transforms, [[1, 0, 0, 1, 0, 0]]);
  let fired = 0;
  host.c2d_on(c, 'keydown', () => { fired++; });
  host.c2d_on(c, 'mousemove', () => { fired++; });
  listeners['doc:keydown']({ key: 'a', code: 'KeyA', shiftKey: true });
  assert.equal(fired, 1);
  assert.equal(host.c2d_ev_num(c, 'x'), 0);
  assert.equal(host.c2d_ev_num(c, 'y'), 0);
  assert.equal(host.c2d_ev_str(c, 'key'), 'a');
  listeners.mousemove({ clientX: 60, clientY: 45, button: 0 });
  assert.equal(host.c2d_ev_num(c, 'x'), 100);
  assert.equal(host.c2d_ev_num(c, 'y'), 50);
});
