// RATIO-INDEPENDENT: release semantics against a stub document - which listeners are removed, which
// blob URL is revoked, which font face leaves the set. No pixel is read and no page is loaded. The one
// ratio-sensitive line in this host (the transform composed at creation) is asserted at 1, 2 and 3 in
// tests/canvas_host_dpr.test.js.
// c2d_release returns what a handle held: the blob URL of c2d_image_from_bytes is revoked,
// c2d_on listeners (key listeners live on the document) are removed, a loaded font face
// leaves the document's set, and the last event record is dropped. Pure node with stubs; no
// browser needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installCanvasHost } from '../compiler/backend/canvas_host.js';

const makeHost = () => {
  const nodes = [{ tag: 'ui-root' }];
  const errors = [];
  const host = {
    $nodes: nodes,
    $el: (h) => nodes[h] ?? (() => { throw new Error('bad handle ' + h); })(),
    $keep: (n) => { nodes.push(n); return nodes.length - 1; },
    err: (s) => errors.push(s),
    $errors: errors,
  };
  return host;
};

const makeEl = () => {
  const listeners = [];
  // A canvas element always answers getContext, and the host now composes the device pixel ratio
  // onto that context right after it assigns width and height (the assignment resets the matrix).
  // A fake without one is not a canvas: it is a node the host would have to special-case, and a
  // host that special-cased it would skip the composition in exactly the case this is for.
  const ctx = { transforms: [], setTransform(...a) { this.transforms.push(a); } };
  return {
    width: 100, height: 100, style: {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    addEventListener: (name, fn) => listeners.push([name, fn]),
    removeEventListener: (name, fn) => {
      const i = listeners.findIndex(([n, f]) => n === name && f === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
    $listeners: listeners,
    dispatch: (name, ev) => listeners.filter(([n]) => n === name).forEach(([, f]) => f(ev ?? {})),
  };
};

const makeDoc = () => {
  const el = makeEl();
  return {
    createElement: () => makeEl(),
    fonts: { added: [], deleted: [], add(f) { this.added.push(f); }, delete(f) { this.deleted.push(f); return true; }, status: 'loaded' },
    addEventListener: el.addEventListener,
    removeEventListener: el.removeEventListener,
    $listeners: el.$listeners,
    dispatch: el.dispatch,
  };
};

test('c2d_image_from_bytes: blob URL is revoked when the handle is released', () => {
  let created = 0, revoked = 0;
  const realCreate = URL.createObjectURL, realRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => { created++; return 'blob:fake-' + created; };
  URL.revokeObjectURL = () => { revoked++; };
  const RealImage = globalThis.Image;
  globalThis.Image = class { constructor() { this.$failed = false; } };
  try {
    const host = makeHost();
    const doc = makeDoc();
    installCanvasHost(host, doc);
    for (let i = 0; i < 50; i++) {
      const h = host.c2d_image_from_bytes(new Uint8Array([1, 2, 3]), 'image/png');
      host.c2d_release(h);
    }
    assert.equal(created, 50);
    assert.equal(revoked, 50, 'every blob URL must be revoked on release');
    assert.deepEqual(host.$errors, []);
  } finally {
    URL.createObjectURL = realCreate; URL.revokeObjectURL = realRevoke;
    globalThis.Image = RealImage;
  }
});

test('c2d_release of an image without a blob URL revokes nothing', () => {
  let revoked = 0;
  const realRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = () => { revoked++; };
  const RealImage = globalThis.Image;
  globalThis.Image = class { constructor() { this.$failed = false; } };
  try {
    const host = makeHost();
    installCanvasHost(host, makeDoc());
    const h = host.c2d_image_load('https://example.com/x.png');
    host.c2d_release(h);
    assert.equal(revoked, 0);
    assert.deepEqual(host.$errors, []);
  } finally {
    URL.revokeObjectURL = realRevoke;
    globalThis.Image = RealImage;
  }
});

test('c2d_on key listener is removed from the document on release', () => {
  const host = makeHost();
  const doc = makeDoc();
  installCanvasHost(host, doc);
  const c = host.c2d_create(100, 100);
  let calls = 0;
  host.c2d_on(c, 'keydown', () => { calls++; });
  doc.dispatch('keydown', { key: 'a', code: 'KeyA' });
  assert.equal(calls, 1);
  host.c2d_release(c);
  doc.dispatch('keydown', { key: 'b', code: 'KeyB' });
  assert.equal(calls, 1, 'a released canvas must not keep receiving document key events');
  assert.equal(doc.$listeners.length, 0, 'no listener left on the document');
  assert.deepEqual(host.$errors, []);
});

test('c2d_on element listener is removed on release', () => {
  const host = makeHost();
  const doc = makeDoc();
  installCanvasHost(host, doc);
  const c = host.c2d_create(100, 100);
  const el = host.$el(c);
  let calls = 0;
  host.c2d_on(c, 'pointerdown', () => { calls++; });
  el.dispatch('pointerdown', { clientX: 5, clientY: 6, button: 0, buttons: 1 });
  assert.equal(calls, 1);
  host.c2d_release(c);
  el.dispatch('pointerdown', { clientX: 7, clientY: 8, button: 0, buttons: 1 });
  assert.equal(calls, 1);
  assert.equal(el.$listeners.length, 0);
  assert.deepEqual(host.$errors, []);
});

test('c2d_release drops the font face from the document set', () => {
  const RealFontFace = globalThis.FontFace;
  globalThis.FontFace = class { constructor(family, src) { this.family = family; this.src = src; } load() { return { then() {} }; } };
  try {
    const host = makeHost();
    const doc = makeDoc();
    installCanvasHost(host, doc);
    const h = host.c2d_font_load('Demo', 'https://example.com/demo.woff2');
    host.c2d_release(h);
    assert.equal(doc.fonts.deleted.length, 1, 'the face must leave the document font set');
    assert.deepEqual(host.$errors, []);
  } finally {
    globalThis.FontFace = RealFontFace;
  }
});

test('c2d_stop kills the animation loop and removes all listeners (page Restart)', () => {
  const host = makeHost();
  const doc = makeDoc();
  installCanvasHost(host, doc);
  const c = host.c2d_create(100, 100);
  const el = host.$el(c);
  let keys = 0, moves = 0, frames = 0;
  host.c2d_on(c, 'keydown', () => { keys++; });
  host.c2d_on(c, 'pointermove', () => { moves++; });
  // Stub rAF: queue callbacks, pump manually. The program re-registers each frame, as a real
  // loop does.
  const queue = [];
  const realRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => { queue.push(cb); return queue.length; };
  try {
    const pump = () => { const q = queue.splice(0); q.forEach((cb) => cb(16)); };
    const frame = () => { frames++; host.c2d_raf(frame); };
    host.c2d_raf(frame);
    pump(); pump();
    assert.equal(frames, 2);
    host.c2d_stop();
    pump(); pump();
    assert.equal(frames, 2, 'a stopped install draws no more frames');
    doc.dispatch('keydown', { key: 'a', code: 'KeyA' });
    el.dispatch('pointermove', { clientX: 1, clientY: 1 });
    assert.equal(keys, 0, 'document key listeners are gone');
    assert.equal(moves, 0, 'element listeners are gone');
    assert.equal(doc.$listeners.length, 0);
    assert.equal(el.$listeners.length, 0);
    assert.deepEqual(host.$errors, []);
  } finally {
    globalThis.requestAnimationFrame = realRaf;
  }
});

test('a fresh install after c2d_stop is unaffected (page Restart runs again)', () => {
  const host1 = makeHost();
  const doc = makeDoc();
  installCanvasHost(host1, doc);
  const c1 = host1.c2d_create(100, 100);
  let keys1 = 0;
  host1.c2d_on(c1, 'keydown', () => { keys1++; });
  host1.c2d_stop();
  const host2 = makeHost();
  installCanvasHost(host2, doc);
  const c2 = host2.c2d_create(100, 100);
  let keys2 = 0;
  host2.c2d_on(c2, 'keydown', () => { keys2++; });
  doc.dispatch('keydown', { key: 'a', code: 'KeyA' });
  assert.equal(keys1, 0);
  assert.equal(keys2, 1, 'the new run receives keys normally');
  assert.deepEqual(host2.$errors, []);
});

test('releasing a plain canvas still works and forgets its event record', () => {
  const host = makeHost();
  const doc = makeDoc();
  installCanvasHost(host, doc);
  const c = host.c2d_create(100, 100);
  const el = host.$el(c);
  host.c2d_on(c, 'pointermove', () => {});
  el.dispatch('pointermove', { clientX: 1, clientY: 2 });
  assert.equal(host.c2d_ev_num(c, 'x'), 1);
  host.c2d_release(c);
  assert.equal(host.$nodes[c], null);
  assert.equal(el.$listeners.length, 0);
  assert.deepEqual(host.$errors, []);
});

test('an image load finishing after c2d_stop does not call the old program (page Restart)', () => {
  const RealImage = globalThis.Image, RealHTMLImage = globalThis.HTMLImageElement;
  const pending = [];
  globalThis.Image = globalThis.HTMLImageElement = class {
    constructor() { this.complete = false; this.naturalWidth = 0; }
    addEventListener(n, f) { if (n === 'load') pending.push(f); }
    removeEventListener() {}
  };
  try {
    const host = makeHost();
    installCanvasHost(host, makeDoc());
    const h = host.c2d_image_load('pic.png');
    let fired = 0;
    host.c2d_image_on_load(h, () => { fired++; });
    host.c2d_stop(); // the page restarts while the image is still loading
    pending.forEach((f) => f());
    assert.equal(fired, 0, 'the old run is not called back after Restart');
    assert.deepEqual(host.$errors, []);
  } finally {
    globalThis.Image = RealImage; globalThis.HTMLImageElement = RealHTMLImage;
  }
});

test('a font load finishing after c2d_stop stays quiet and out of the document set', async () => {
  const RealFontFace = globalThis.FontFace;
  let settle;
  globalThis.FontFace = class {
    constructor(family) { this.family = family; }
    load() { return new Promise((res) => { settle = res; }); }
  };
  try {
    const host = makeHost();
    const doc = makeDoc();
    installCanvasHost(host, doc);
    const h = host.c2d_font_load('F', 'f.woff2');
    let fired = 0;
    host.c2d_font_on_load(h, () => { fired++; });
    host.c2d_stop(); // the page restarts while the font is still loading
    settle();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(fired, 0, 'the old run is not called back after Restart');
    assert.equal(doc.fonts.added.length, 0, 'the stopped run does not add to the document fonts');
    assert.deepEqual(host.$errors, []);
  } finally {
    globalThis.FontFace = RealFontFace;
  }
});

test('c2d_stop (page Restart) revokes the blob URLs of the old install and a later release revokes nothing twice', () => {
  let created = 0, revoked = 0;
  const realCreate = URL.createObjectURL, realRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => { created++; return 'blob:stop-' + created; };
  URL.revokeObjectURL = () => { revoked++; };
  const RealImage = globalThis.Image;
  globalThis.Image = class { constructor() { this.$failed = false; } };
  try {
    const host = makeHost();
    installCanvasHost(host, makeDoc());
    const hs = [];
    for (let i = 0; i < 5; i++) hs.push(host.c2d_image_from_bytes(new Uint8Array([1, 2, 3]), 'image/png'));
    assert.equal(created, 5);
    host.c2d_stop();
    assert.equal(revoked, 5, 'every blob URL of the stopped install must be revoked');
    host.c2d_release(hs[0]);
    assert.equal(revoked, 5, 'a release after the stop must not revoke again');
    assert.deepEqual(host.$errors, []);
  } finally {
    URL.createObjectURL = realCreate; URL.revokeObjectURL = realRevoke;
    globalThis.Image = RealImage;
  }
});
