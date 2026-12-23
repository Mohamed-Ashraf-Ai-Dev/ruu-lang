// RATIO-INDEPENDENT: GL host release semantics on a stub - which context is deleted, which handle is
// invalidated. No canvas is drawn and no pixel is read, so there is no ratio for this file to see.
// gl_host release paths with a fake GL: a WebGL1 vertex array (an OES_vertex_array_object
// object, not a WebGLVertexArrayObject) must be deleted through the extension, a WebGL2 one
// through the context, and gl_destroy must take its input listeners off the canvas.
// Pure node with stubs; the real-GPU checks live in gl_wasm.test.js (headless Chrome).
import test from 'node:test';
import assert from 'node:assert/strict';
import { installGlHost } from '../compiler/backend/gl_host.js';

// The instanceof checks in gl_delete_object reference the WebGL classes; node has none.
for (const n of ['WebGLProgram', 'WebGLShader', 'WebGLBuffer', 'WebGLTexture', 'WebGLFramebuffer', 'WebGLRenderbuffer', 'WebGLVertexArrayObject']) {
  if (!globalThis[n]) globalThis[n] = class {};
}

const makeCanvas = () => {
  const listeners = [];
  return {
    width: 100, height: 100, style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    addEventListener: (name, fn) => listeners.push([name, fn]),
    removeEventListener: (name, fn) => {
      const i = listeners.findIndex(([n, f]) => n === name && f === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
    $listeners: listeners,
  };
};

const makeDoc = () => ({ addEventListener: () => {}, removeEventListener: () => {} });

const makeHost = (canvas) => {
  const errors = [];
  return {
    $el: () => canvas,
    err: (s) => errors.push(s),
    $errors: errors,
  };
};

const gl1 = (vaoExt) => ({
  getExtension: (name) => (name === 'OES_vertex_array_object' ? vaoExt : name === 'ANGLE_instanced_arrays' ? {} : name === 'WEBGL_lose_context' ? { loseContext() {} } : null),
});

const gl2 = (counts) => ({
  createVertexArray: () => ({}),
  deleteVertexArray: () => { counts.deleted++; },
  getExtension: () => null,
});

test('WebGL1: gl_delete_object deletes a VAO through the OES extension', () => {
  const counts = { created: 0, deleted: 0 };
  const vaoExt = { createVertexArrayOES: () => { counts.created++; return {}; }, deleteVertexArrayOES: () => { counts.deleted++; } };
  const canvas = makeCanvas();
  canvas.getContext = (kind) => (kind === 'webgl' ? gl1(vaoExt) : null);
  const host = makeHost(canvas);
  installGlHost(host, makeDoc());
  const id = host.gl_create(1, false);
  assert.ok(id > 0);
  assert.equal(host.gl_version(), 1);
  const h = host.gl_vao();
  assert.ok(h > 0, 'VAO handle');
  assert.equal(host.$gl_live().objects, 1);
  host.gl_delete_object(h);
  assert.equal(counts.deleted, 1, 'the OES extension must delete the VAO');
  assert.equal(host.$gl_live().objects, 0);
  assert.deepEqual(host.$errors, []);
});

test('WebGL2: gl_delete_object deletes a VAO through the context', () => {
  const counts = { deleted: 0 };
  const canvas = makeCanvas();
  canvas.getContext = (kind) => (kind === 'webgl2' ? gl2(counts) : null);
  const host = makeHost(canvas);
  installGlHost(host, makeDoc());
  const id = host.gl_create(1, false);
  assert.equal(host.gl_version(), 2);
  const h = host.gl_vao();
  host.gl_delete_object(h);
  assert.equal(counts.deleted, 1);
  assert.equal(host.$gl_live().objects, 0);
  assert.deepEqual(host.$errors, []);
});

test('gl_destroy removes the input listeners it put on the canvas', () => {
  const canvas = makeCanvas();
  canvas.getContext = (kind) => (kind === 'webgl' ? gl1({ createVertexArrayOES: () => ({}), deleteVertexArrayOES: () => {} }) : null);
  const host = makeHost(canvas);
  installGlHost(host, makeDoc());
  const id = host.gl_create(1, false);
  assert.equal(canvas.$listeners.length, 5, 'pointermove/down/up/leave + wheel');
  host.gl_destroy(id);
  assert.equal(canvas.$listeners.length, 0, 'a destroyed context leaves no listeners behind');
  assert.equal(host.$gl_live().contexts, 0);
  assert.deepEqual(host.$errors, []);
});

test('gl_dispose drops a texture load still in flight (page Restart)', () => {
  const uploads = [];
  const gl = {
    createTexture: () => ({}),
    bindTexture: () => {},
    texImage2D: (...a) => uploads.push(a),
    texParameteri: () => {},
    getExtension: () => null,
    TEXTURE_2D: 0x0de1, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
  };
  const canvas = makeCanvas();
  canvas.getContext = (kind) => (kind === 'webgl2' ? gl : null);
  const images = [];
  const RealImage = globalThis.Image;
  globalThis.Image = class { constructor() { images.push(this); } };
  try {
    const host = makeHost(canvas);
    installGlHost(host, makeDoc());
    host.gl_create(1, false);
    const tex = host.gl_texture();
    let called = 0;
    host.gl_tex_from_url(tex, 'https://example.com/a.png', () => { called++; });
    assert.equal(images.length, 1);
    host.gl_dispose();
    images[0].width = 8; images[0].height = 8;
    images[0].onload();
    assert.equal(called, 0, 'the old run callback must not fire after Restart');
    assert.equal(uploads.length, 1, 'only the placeholder pixel was uploaded');
    assert.deepEqual(host.$errors, []);
  } finally {
    globalThis.Image = RealImage;
  }
});

test('a texture load that lands before gl_dispose still works', () => {
  const gl = {
    createTexture: () => ({}),
    bindTexture: () => {},
    texImage2D: () => {},
    texParameteri: () => {},
    getExtension: () => null,
    TEXTURE_2D: 0x0de1, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
  };
  const canvas = makeCanvas();
  canvas.getContext = (kind) => (kind === 'webgl2' ? gl : null);
  const images = [];
  const RealImage = globalThis.Image;
  globalThis.Image = class { constructor() { images.push(this); } };
  try {
    const host = makeHost(canvas);
    installGlHost(host, makeDoc());
    host.gl_create(1, false);
    let called = 0;
    host.gl_tex_from_url(host.gl_texture(), 'https://example.com/a.png', () => { called++; });
    images[0].width = 8; images[0].height = 8;
    images[0].onload();
    assert.equal(called, 1);
    assert.deepEqual(host.$errors, []);
  } finally {
    globalThis.Image = RealImage;
  }
});

test('a VAO survives a context switch: deleted through the context that made it', () => {
  const counts1 = { deleted: 0 };
  const vaoExt = { createVertexArrayOES: () => ({}), deleteVertexArrayOES: () => { counts1.deleted++; } };
  const canvas1 = makeCanvas();
  canvas1.getContext = (kind) => (kind === 'webgl' ? gl1(vaoExt) : null);
  const canvas2 = makeCanvas();
  canvas2.getContext = (kind) => (kind === 'webgl' ? gl1({ createVertexArrayOES: () => ({}), deleteVertexArrayOES: () => {} }) : null);
  const canvases = [canvas1, canvas2];
  const errors = [];
  const host = { $el: (h) => canvases[h - 1], err: (s) => errors.push(s) };
  installGlHost(host, makeDoc());
  const id1 = host.gl_create(1, false);
  const h = host.gl_vao();
  const id2 = host.gl_create(2, false); // gl_create switches the current context
  assert.notEqual(id1, id2);
  host.gl_delete_object(h);
  assert.equal(counts1.deleted, 1, 'deleted through the creating context, not the current one');
  assert.deepEqual(errors, []);
});

test('gl_dispose removes canvas hooks and document key listeners (page Restart)', () => {
  const canvas = makeCanvas();
  canvas.getContext = (kind) => (kind === 'webgl' ? gl1({ createVertexArrayOES: () => ({}), deleteVertexArrayOES: () => {} }) : null);
  const docListeners = [];
  const doc = {
    addEventListener: (n, f) => docListeners.push([n, f]),
    removeEventListener: (n, f) => {
      const i = docListeners.findIndex(([a, b]) => a === n && b === f);
      if (i >= 0) docListeners.splice(i, 1);
    },
  };
  const host = makeHost(canvas);
  installGlHost(host, doc);
  host.gl_create(1, false);
  assert.equal(canvas.$listeners.length, 5);
  assert.equal(docListeners.length, 2, 'keydown + keyup');
  host.gl_dispose();
  assert.equal(canvas.$listeners.length, 0, 'canvas hooks go with the install');
  assert.equal(docListeners.length, 0, 'document key listeners go with the install');
  assert.equal(host.$keys_hooked, false, 'a later install hooks the keys again');
  // The next run on the same host works normally.
  installGlHost(host, doc);
  host.gl_create(1, false);
  assert.equal(docListeners.length, 2);
  assert.deepEqual(host.$errors, []);
});

test('gl_dispose releases each live WebGL context once, and a second dispose does nothing', () => {
  const counts = { lost: 0 };
  const mkCtx = () => ({ getExtension: (n) => (n === 'WEBGL_lose_context' ? { loseContext() { counts.lost++; } } : null), isContextLost: () => false });
  const canvases = [makeCanvas(), makeCanvas()];
  for (const c of canvases) c.getContext = (kind) => (kind === 'webgl2' ? mkCtx() : null);
  const host = { $el: (h) => canvases[h - 1], err: () => {}, $errors: [] };
  installGlHost(host, makeDoc());
  assert.ok(host.gl_create(1, false) > 0);
  assert.ok(host.gl_create(2, false) > 0);
  host.gl_dispose();
  assert.equal(counts.lost, 2, 'one release per live context');
  host.gl_dispose();
  assert.equal(counts.lost, 2, 'a second dispose must not release them again');
  assert.deepEqual(host.$errors, []);
});
