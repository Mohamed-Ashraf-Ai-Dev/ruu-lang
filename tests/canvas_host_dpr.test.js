// RATIO-MATRIX: this file IS the arithmetic of the ratio, one fakeDom(dpr) per case - 3, 1, 2 and 3
// again - and every assertion is about what the host does with that number (backing store, CSS box,
// composed transform, resize, reset). It cannot be collapsed to a single ratio because the ratio is
// its subject; the pixel proof at 1, 2 and 3 is tests/canvas_host.test.js.
// THE CANVAS HOST COMPOSES THE DEVICE PIXEL RATIO ITSELF, so no program has to. These are the
// arithmetic checks for that, against a stub document: they run everywhere, in a second, and they
// pin the three things that make a ratio-aware canvas correct - the backing store is the logical
// size times the ratio, the CSS box stays the logical size, and the context carries the ratio so a
// program's own coordinates are unchanged.
//
// The pixel proof is elsewhere: tests/canvas_host.test.js runs the same host in headless Chrome, and
// the branch that introduced this carries DPR 1 against DPR 3 captures of the same events. What this
// file adds is the part that would otherwise only be checked by eye - that the scale is applied AFTER
// the width assignment that erases it, and that every absolute transform setter composes the ratio
// instead of replacing it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installCanvasHost } from '../compiler/backend/canvas_host.js';

// A document with just enough canvas in it: assigning width or height resets the context to the
// identity matrix, which is what a real canvas does and the reason the host has to set the scale
// after the assignment rather than before it.
function fakeDom(dpr) {
  const log = [];
  const nodes = [];
  const doc = {
    createElement(tag) {
      const c = {
        tagName: tag, style: {}, $ctx: null, _w: 0, _h: 0,
        get width() { return this._w; },
        set width(v) { this._w = v; log.push(['width', v]); if (this.$ctx) this.$ctx.setTransform(1, 0, 0, 1, 0, 0); },
        get height() { return this._h; },
        set height(v) { this._h = v; log.push(['height', v]); if (this.$ctx) this.$ctx.setTransform(1, 0, 0, 1, 0, 0); },
        getContext() {
          if (!this.$ctx) {
            this.$ctx = {
              _m: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
              setTransform(a, b, c2, d, e, f) { this._m = { a, b, c: c2, d, e, f }; log.push(['setTransform', a, b, c2, d, e, f]); },
              resetTransform() { this.setTransform(1, 0, 0, 1, 0, 0); },
              getTransform() { return this._m; },
              reset() { this._m = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; log.push(['reset']); },
            };
          }
          return this.$ctx;
        },
      };
      return c;
    },
  };
  const host = {
    $nodes: nodes,
    err: (m) => { throw new Error(m); },
    $keep: (o) => { nodes.push(o); return nodes.length - 1; },
    $el: (h) => nodes[h],
  };
  const prev = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = dpr;
  installCanvasHost(host, doc);
  const restore = () => { if (prev === undefined) delete globalThis.devicePixelRatio; else globalThis.devicePixelRatio = prev; };
  return { host, log, nodes, restore };
}

const matrix = (k) => { const m = k.getTransform(); return [m.a, m.b, m.c, m.d, m.e, m.f]; };

test('at 3x the backing store is the logical size times the ratio, the CSS box is the logical size', () => {
  const { host, log, nodes, restore } = fakeDom(3);
  try {
    const c = host.c2d_create(360, 640);
    const node = nodes[c];
    assert.equal(node._w, 1080, 'backing store width is 360 * 3');
    assert.equal(node._h, 1920, 'backing store height is 640 * 3');
    assert.equal(node.style.width, '360px', 'the CSS box stays 360 logical pixels');
    assert.equal(node.style.height, '640px', 'the CSS box stays 640 logical pixels');
    assert.deepEqual(matrix(node.$ctx), [3, 0, 0, 3, 0, 0], 'the context carries the ratio');
    // The assignment resets the matrix, so a scale set before it would be gone: the last event has
    // to be the setTransform, after both assignments.
    const last = log[log.length - 1];
    assert.equal(last[0], 'setTransform', `the scale is composed after the resize, last event was ${JSON.stringify(last)}`);
    assert.equal(host.c2d_width(c), 360, 'width() is the logical width, not the backing store');
    assert.equal(host.c2d_height(c), 640, 'height() is the logical height, not the backing store');
  } finally { restore(); }
});

test('at 1x nothing moves: backing store equals the logical size and the scale is the identity', () => {
  const { host, nodes, restore } = fakeDom(1);
  try {
    const c = host.c2d_create(100, 100);
    assert.equal(nodes[c]._w, 100);
    assert.equal(nodes[c]._h, 100);
    assert.deepEqual(matrix(nodes[c].$ctx), [1, 0, 0, 1, 0, 0]);
    assert.equal(host.c2d_width(c), 100);
  } finally { restore(); }
});

test('resize takes logical pixels and re-applies the ratio after the assignment that erases it', () => {
  const { host, nodes, restore } = fakeDom(2);
  try {
    const c = host.c2d_create(360, 640);
    host.c2d_resize(c, 90, 45);
    assert.equal(nodes[c]._w, 180, '90 logical pixels at 2x is a 180-pixel backing store');
    assert.equal(nodes[c]._h, 90);
    assert.equal(nodes[c].style.width, '90px');
    assert.deepEqual(matrix(nodes[c].$ctx), [2, 0, 0, 2, 0, 0]);
    assert.equal(host.c2d_width(c), 90);
    assert.equal(host.c2d_height(c), 45);
  } finally { restore(); }
});

test('reset() clears the state and restores the ratio, so the first reset does not unsharpen the canvas', () => {
  const { host, nodes, restore } = fakeDom(3);
  try {
    const c = host.c2d_create(360, 640);
    host.c2d_set_transform(c, 2, 0, 0, 2, 5, 5);
    host.c2d_reset(c);
    assert.deepEqual(matrix(nodes[c].$ctx), [3, 0, 0, 3, 0, 0], 'reset leaves the device scale, not the identity');
  } finally { restore(); }
});

test('the absolute transform setters take logical coordinates and get_transform undoes the ratio', () => {
  const { host, nodes, restore } = fakeDom(3);
  try {
    const c = host.c2d_create(360, 640);
    host.c2d_set_transform(c, 1, 0, 0, 1, 10, 20);
    assert.deepEqual(matrix(nodes[c].$ctx), [3, 0, 0, 3, 30, 60], 'the device matrix is the logical one times the ratio');
    const logical = [0, 1, 2, 3, 4, 5].map((i) => host.c2d_get_transform(c, i));
    assert.deepEqual(logical, [1, 0, 0, 1, 10, 20], 'get_transform returns what set_transform was given');
    host.c2d_reset_transform(c);
    assert.deepEqual(matrix(nodes[c].$ctx), [3, 0, 0, 3, 0, 0], 'reset_transform returns to the device scale, not to the identity');
    assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => host.c2d_get_transform(c, i)), [1, 0, 0, 1, 0, 0]);
  } finally { restore(); }
});

test('create_with keeps the ratio and the context options together', () => {
  const { host, nodes, restore } = fakeDom(2);
  try {
    const c = host.c2d_create_ex(200, 100, true, true);
    assert.equal(nodes[c]._w, 400);
    assert.equal(nodes[c]._h, 200);
    assert.deepEqual(matrix(nodes[c].$ctx), [2, 0, 0, 2, 0, 0]);
    assert.equal(host.c2d_width(c), 200);
  } finally { restore(); }
});
