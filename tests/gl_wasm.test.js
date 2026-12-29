// RATIO-MATRIX for the screenshot, RATIO-GAP with an argument for the rest.
//
// The screenshot test below runs at ratios 1, 2 and 3: the picture is in DEVICE pixels, so every
// coordinate it reads is multiplied by the ratio, and that is the half of the GL ratio contract a
// wasm-only defect could break - a host that composes the ratio in one backend and not the other.
//
// The read-back tests and the cross-backend tests stay at ratio 1, and the reason is about what they
// compare rather than about the toolchain: each one asserts that two runs AT THE SAME RATIO agree -
// wasm against js, WebGL1 against WebGL2, a texture through two paths. The ratio axis for the scenes
// themselves is tests/gl.test.js, which runs the SAME example sources through the js backend at 1, 2
// and 3; a scene that drew at a third of its size would fail there. What this file adds is that the
// second backend agrees, which is a claim that does not become truer by being made three times - and
// the file already builds every example through zig, so a ratio loop here multiplies the slowest part
// of the suite.
// The gl examples built for the WASM backend (`--backend=wasm --target=html`, host calls through
// the extern imports) and run in headless Chrome with software WebGL. Same checks as gl.test.js:
// pixels read back from the framebuffer, a decoded screenshot compared against them, synthetic
// input; plus the wasm build must print exactly the same probe pixels as the js build.
// Skipped when there is no Chrome or no zig. Run: node --test tests/gl_wasm.test.js
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { dumpPageWhenReady, requireWebGL, GL_ARGS } from './_chrome_page.mjs';
import { RATIOS, ratioName, chromeArgsForRatio } from './_render_ratios.mjs';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getBackend } from '../compiler/backend/index.js';
const zigOk = getBackend('wasm').available().ok;
const chrome0 = ['google-chrome', 'chromium', 'chromium-browser'].find((c) => spawnSync(c, ['--version']).status === 0);
const chrome = zigOk ? chrome0 : undefined;

// ONE NAMED FAILURE INSTEAD OF THIRTEEN. A box with no WebGL used to take this file down as ten
// assertion errors that read like pixel bugs; it is a runner condition, and it says so once, with the
// load and the process count recorded at the moment of the denial.
before(async () => { if (chrome) await requireWebGL(); });
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

// Makes getContext('webgl2') fail so gl_create falls back to WebGL1; records which contexts were handed out.
const WEBGL1_SHIM = `<script>(() => { const g = HTMLCanvasElement.prototype.getContext; const got = [];
  HTMLCanvasElement.prototype.getContext = function (t, ...a) { if (t === 'webgl2') { got.push('webgl2:denied'); return null; }
    const c = g.call(this, t, ...a); if (/webgl/.test(t)) got.push(t + ':' + !!c); document.documentElement.dataset.ctx = got.join(','); return c; }; })();</script>`;

// Headless Chrome under --virtual-time-budget fires only 1-3 real rAF frames (a plain rAF page does the same), so
// drive rAF from timers, which virtual time advances deterministically.
const RAF_SHIM = '<script>window.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 16);</script>';

// What the page did, in one line, for an assertion message. The message used to be the page's own
// text, so a page that produced nothing failed with `error: ''` - the red named neither the page nor
// the condition. This says whether the page signalled ready, how long it took, its boot record, and
// how many bytes reached the box.
function shapeOf(r, text) {
  const where = r.ready
    ? (r.settled
      ? `signalled ready after ${r.elapsedMs} ms and its box went quiet`
      : `signalled ready after ${r.elapsedMs} ms but its box was still changing at the deadline`)
    : `never signalled ready (${r.elapsedMs} ms)`;
  return `page ${where}` +
    (r.boot ? `; boot record ${JSON.stringify(r.boot)}` : '') +
    (r.error ? `; harness error ${JSON.stringify(r.error)}` : '') +
    `; output box ${text.length} bytes` + (text.length ? `: ${JSON.stringify(text.slice(0, 200))}` : ': EMPTY');
}

// One build per (example, backend): the ratio is a property of the screen, and rebuilding through zig
// per ratio would make this file's slowest step three times slower for no new evidence.
const built = new Map();
async function runExample(name, backend = 'wasm', { webgl1 = false, shot = false, dpr = 1 } = {}) {
  const key = `${name}|${backend}`;
  let out = built.get(key);
  if (!out) {
    out = mkdtempSync(join(tmpdir(), 'ruu-gl-'));
    execFileSync('node', [ruu, 'build', new URL(`../examples/gl/${name}.ruu`, import.meta.url).pathname, `--backend=${backend}`, '--target=html', `--out=${out}`]);
    built.set(key, out);
  }
  let page = join(out, 'program.html');
  { const h = readFileSync(page, 'utf8'); const k = h.indexOf('<head>') + 6; page = join(out, 'test.html'); writeFileSync(page, h.slice(0, k) + RAF_SHIM + (webgl1 ? WEBGL1_SHIM : '') + h.slice(k)); }
  // Wait for the page's own ready marker and for its output box to go quiet, then read the DOM -
  // and, when the caller needs the rendered canvas, the screenshot - from that same run. The fixed
  // --virtual-time-budget it replaces was a wall-clock guess: a page whose wasm compiles off-thread
  // can be dumped before it prints, which is how `texture_url on wasm` went red with an empty box.
  const shotPath = shot ? join(out, `shot-${dpr}.png`) : null;
  // THE WINDOW IS SET HERE, NOT DISCOVERED. Without --window-size this launcher inherited the headless
  // default, and a screenshot assertion then measured whatever that default happened to be on the day:
  // 780 CSS wide at ratio 1 and 500 at ratio 2, which is not a model of anything. A test whose subject
  // is a default it does not set moves the next time the default does.
  const r = await dumpPageWhenReady(`file://${page}`, { deadlineMs: 30000, screenshotPath: shotPath, args: [...chromeArgsForRatio(dpr, GL_ARGS), '--window-size=600,500'] });
  // The shim records every context it handed out in data-ctx. A page that never called getContext
  // has no attribute at all, and that is a different condition from a context of the wrong kind:
  // keep the two apart so a missing attribute cannot read as a WebGL problem.
  const ctxMatch = /data-ctx="([^"]*)"/.exec(r.html);
  const ctx = ctxMatch ? ctxMatch[1] : '';
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.html);
  assert.ok(m, `no output box in the page (${r.ready ? `ready after ${r.elapsedMs} ms` : `never ready, ${r.elapsedMs} ms`}; boot ${JSON.stringify(r.boot)}; harness error ${JSON.stringify(r.error)})`);
  const text = m[1].replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const px = {};
  for (const line of text.split('\n')) {
    const g = /^(\w[\w-]*) (\d+),(\d+),(\d+),(\d+)$/.exec(line.trim());
    if (g) px[g[1]] = g.slice(2).map(Number);
  }
  const grid = [...text.matchAll(/^grid (\d+),(\d+) (\d+),(\d+),(\d+),\d+$/gm)].map((g) => g.slice(1, 6).map(Number));
  const shape = shapeOf(r, text);
  // A page that never goes quiet is read at the deadline, which is the fixed-budget race in another
  // form: the box may still be growing when it is read. Every page in this file was measured to
  // reach ready and go quiet in about 1.5 s (triangle, cube3d, sprites2d, offscreen, texture_url),
  // and a page that keeps printing runs the deadline out with settled false - so a red here names
  // that condition instead of reporting a page that was read too early.
  assert.ok(r.settled, `the page never went quiet, so its output may be incomplete: ${shape}`);
  return { text, px, grid, ctx, hasCtx: Boolean(ctxMatch), ready: r.ready, settled: r.settled, shape, dpr, png: () => decodePng(readFileSync(shotPath)) };
}

// Minimal PNG reader (8-bit RGB/RGBA, no interlace): returns { w, h, at(x, y) -> [r,g,b] }.
function decodePng(buf) {
  let p = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; assert.equal(d[8], 8); assert.equal(d[12], 0); }
    if (type === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[y * stride + i - bpp] : 0, b = y ? out[(y - 1) * stride + i] : 0, c = i >= bpp && y ? out[(y - 1) * stride + i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * stride + i] = v & 255;
    }
  }
  return { w, h, at: (x, y) => [out[y * stride + x * bpp], out[y * stride + x * bpp + 1], out[y * stride + x * bpp + 2]] };
}

test('triangle: clear colour and an interpolated corner', { skip: !chrome }, async () => {
  const { text, px, shape } = await runExample('triangle');
  assert.deepEqual(px.corner, [0, 0, 51, 255]);
  assert.ok(px.center[0] > 40 && px.center[1] > 40 && px.center[2] > 40, shape);
});

test('cube3d: lit red cube, green sphere, textured floor, background', { skip: !chrome }, async () => {
  const { text, px, shape } = await runExample('cube3d');
  assert.deepEqual(px.bg, [20, 23, 36, 255]);
  assert.ok(px['cube-face'][0] > 100 && px['cube-face'][1] < 60 && px['cube-face'][2] < 60, shape);
  assert.ok(px.ball[1] > 120 && px.ball[0] < 90, shape);
  assert.ok(px.floor[0] > 200 && px.floor[1] > 200, shape);
  assert.ok(!/error/.test(text), shape);
});

test('sprites2d: tiles, sprite, translucent rect, batching', { skip: !chrome }, async () => {
  const { text, px, shape } = await runExample('sprites2d');
  assert.deepEqual(px.brick, [170, 70, 50, 255]);
  assert.deepEqual(px.water.slice(0, 3), [40, 110, 200]);
  assert.deepEqual(px.hero, [250, 200, 60, 255]);
  assert.ok(px.shade[1] < px.grass[1] && px.shade[1] > 20, shape);
  assert.ok(/draws [1-6]\b/.test(text), shape);
});

test('offscreen: render target drawn into, then sampled as a sprite', { skip: !chrome }, async () => {
  const { text, px, shape } = await runExample('offscreen');
  const c = px['target-center'];
  assert.ok(c[2] > 120 && c[0] < 80, shape);                       // lit blue cube
  assert.deepEqual(px['target-corner'], [51, 0, 77, 255]);          // the target's clear colour
  assert.deepEqual(px['screen-copy'], c);                            // same pixel after the sprite pass
  assert.ok(Math.abs(px['screen-tint'][1] - c[1] / 2) <= 1 && Math.abs(px['screen-tint'][2] - c[2] / 2) <= 1, shape);
  assert.ok(!/gl: /.test(text), shape);
});

// THE SCREENSHOT IS IN DEVICE PIXELS, so every coordinate below is multiplied by the ratio before it
// is read, and the file runs it at 1, 2 and 3. This is the one place a wasm-only ratio defect shows:
// the read-back tests compare two runs at the same ratio, and a backend that forgot the ratio would
// agree with itself there.
for (const dpr of RATIOS) {
  test(ratioName('offscreen: the screenshot shows the target upright, a tinted copy and a mirrored copy', dpr), { skip: !chrome }, async () => {
  const { text, grid, png, shape } = await runExample('offscreen', 'wasm', { shot: true, dpr });
  assert.equal(grid.length, 81, shape);
  const img = png();
  const D = (v) => v * dpr;
  // The width is the window this launcher asked for, times the ratio: 600, 1200, 1800. The height is
  // the viewport, which is the window minus the browser's own chrome and is not a number this test
  // chose - so it is asserted against the ratio-1 picture instead of against a guess, and what it
  // says is that the picture scales rather than being cropped or letterboxed.
  assert.equal(img.w, 600 * dpr, `the screenshot is the window width times the ratio at ${dpr}`);
  const base = dpr === 1 ? img : (await runExample('offscreen', 'wasm', { shot: true, dpr: 1 })).png();
  assert.equal(img.h, Math.round(base.h * dpr), `the screenshot height at ${dpr} is the ratio-1 height times the ratio`);
  // find the first sprite: its top-left pixel is the first one of the target's clear colour 51,0,77
  let ox = -1, oy = -1;
  for (let y = 0; y < img.h && ox < 0; y++) for (let x = 0; x < img.w; x++) { if (img.at(x, y).join() === '51,0,77') { ox = x - D(10); oy = y - D(10); break; } }
  assert.ok(ox >= 0, 'no canvas found in the screenshot');
  if (process.env.GL_DEBUG) console.log('canvas origin', ox, oy, img.w, img.h);
  const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  // the 81 read-back pixels of the target (y from the bottom) match the first sprite (y from the top)
  let hits = 0;
  const mid = Math.floor(dpr / 2);
  const tol = dpr === 1 ? 3 : 8;
  for (const [gx, gy, r, g, b] of grid) if (near(img.at(ox + D(10 + gx) + mid, oy + D(10 + (127 - gy)) + mid), [r, g, b], tol)) hits++;
  assert.ok(hits >= 79, `target vs sprite: ${hits}/81 sample pixels match`);
  // the tinted copy is the first one with g and b halved; the third is its mirror image
  let tintBad = 0, mirrorBad = 0, cube = 0;
  for (let y = 0; y < D(128); y++) for (let x = 0; x < D(128); x++) {
    const a = img.at(ox + D(10) + x, oy + D(10) + y), t = img.at(ox + D(150) + x, oy + D(10) + y), m = img.at(ox + D(290) + (D(128) - 1 - x), oy + D(10) + y);
    if (!near(t, [a[0], a[1] / 2, a[2] / 2], 3)) tintBad++;
    if (!near(m, a, 2)) mirrorBad++;
    if (a[2] > 100) cube++;
  }
  assert.ok(tintBad < 50, `tint differs on ${tintBad} pixels`);
  assert.ok(mirrorBad < 50, `mirror differs on ${mirrorBad} pixels`);
  assert.ok(cube > 2000 * dpr * dpr && cube < 8000 * dpr * dpr, `cube covers ${cube} pixels at ratio ${dpr}`);
  // upright: the lighter top face is above the darker front face (rows near the top of the cube are lighter)
  const col = D(10 + 64); let first = -1;
  for (let y = 0; y < D(128) && first < 0; y++) if (img.at(ox + col, oy + D(10) + y)[2] > 100) first = y;
  assert.ok(img.at(ox + col, oy + D(10) + first + D(4))[2] > img.at(ox + col, oy + D(10) + first + D(40))[2], 'top face should be brighter than the front face');
  // nothing is drawn below the sprites
  for (let x = 0; x < 500; x += 7) assert.deepEqual(img.at(ox + D(x), oy + D(200)), [0, 0, 0]);
  });
}

test('input: synthetic pointer and key events reach the Ruu loop', { skip: !chrome }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-gl-'));
  execFileSync('node', [ruu, 'build', new URL('../examples/gl/input.ruu', import.meta.url).pathname, "--backend=wasm", '--target=html', `--out=${out}`]);
  const page = readFileSync(join(out, 'program.html'), 'utf8');
  const at = page.lastIndexOf('</body>');
  // Headless Chrome under --virtual-time-budget fires only 1-3 real rAF frames in 9 s (a plain rAF page does the same),
  // so drive rAF from timers, which virtual time advances deterministically.
  const shim = RAF_SHIM;
  const inject = `<script>
// rAF under virtual time is not deterministic, so re-send the events until the loop has seen them
setInterval(() => { const cs = [...document.querySelectorAll('canvas')]; const c = cs[cs.length - 1]; if (!c || c.id) return; const r = c.getBoundingClientRect();
  const ev = (t, o) => c.dispatchEvent(new PointerEvent(t, Object.assign({ bubbles: true, clientX: r.left + 160, clientY: r.top + 120, buttons: 1 }, o)));
  ev('pointermove', { buttons: 0 }); ev('pointerdown', {}); ev('pointerup', { buttons: 0 });
  for (const k of ['ArrowRight', 'Space']) { document.dispatchEvent(new KeyboardEvent('keyup', { code: k })); document.dispatchEvent(new KeyboardEvent('keydown', { code: k })); } }, 250);
</script>`;
  const head = page.indexOf('<head>') + 6;
  const html = (page.slice(0, head) + shim + page.slice(head, at) + inject + page.slice(at));
  writeFileSync(join(out, 'test.html'), html);
  const want = ['key ArrowRight down', 'space pressed', 'pointer at 160.0,120.0', 'click at 160.0,120.0'];
  let text = '';
  for (let attempt = 0; attempt < 1 && !want.every((w) => text.includes(w)); attempt++) { // virtual time is not deterministic: retry
  const r = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--virtual-time-budget=20000', '--window-size=600,500', '--dump-dom', `file://${join(out, 'test.html')}`], { encoding: 'utf8', timeout: 60000 });
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.stdout);
  text = m ? m[1].replace(/<[^>]+>/g, '') : '';
  }
  for (const w of want) assert.ok(text.includes(w), `missing "${w}" in:\n${text}`);
});

test('wasm and js builds print the same probe pixels (triangle, cube3d, sprites2d)', { skip: !chrome, timeout: 240000 }, async () => {
  for (const name of ['triangle', 'cube3d', 'sprites2d']) {
    const w = await runExample(name, 'wasm'), j = await runExample(name, 'js');
    assert.ok(Object.keys(w.px).length >= 2, `${name}: no probes on wasm: ${w.shape}`);
    assert.deepEqual(w.px, j.px, `${name}: wasm and js differ`);
    assert.ok(!/error|trap|gl: /.test(w.text), w.text);
  }
});

test('WebGL1 fallback on wasm: triangle, cube3d, sprites2d, offscreen give the same pixels as WebGL2', { skip: !chrome, timeout: 300000 }, async () => {
  // RUU_GL1_SHARD="k/n" runs only the k-th of n shards of this list so the WebGL1 sweep fits
  // wall-clock-limited shells; unset means all four.
  const [gl1K, gl1N] = (process.env.RUU_GL1_SHARD || '0/1').split('/').map(Number);
  const gl1Apps = ['triangle', 'cube3d', 'sprites2d', 'offscreen'].filter((_, i) => gl1N <= 1 || i % gl1N === gl1K);
  for (const name of gl1Apps) {
    const v1 = await runExample(name, 'wasm', { webgl1: true }), v2 = await runExample(name, 'wasm');
    assert.ok(v1.hasCtx, `${name}: the dumped page carried no data-ctx attribute, so the getContext shim never ran (${v1.shape})`);
    assert.ok(/webgl2:denied,webgl:true/.test(v1.ctx), `${name}: expected a WebGL1 context, got "${v1.ctx}"`);
    assert.ok(!/error|trap|gl: /.test(v1.text), `${name} on WebGL1: ${v1.shape}`);
    if (Object.keys(v2.px).length) assert.deepEqual(v1.px, v2.px, `${name}: WebGL1 and WebGL2 differ`);
    else assert.equal(v1.text, v2.text, `${name}: output differs`);
  }
});

test('texture_url on wasm: a data: PNG loads async, keeps the nearest filter, exact colours', { skip: !chrome }, async () => {
  const { text, px, shape } = await runExample('texture_url');
  assert.ok(/^size 2x2$/m.test(text), shape);
  const t = Object.fromEntries([...text.matchAll(/^(topleft|topright|botleft|botright) (\d+),(\d+),(\d+),(\d+)$/gm)].map((m) => [m[1], m.slice(2).map(Number)]));
  assert.deepEqual(t, { topleft: [255, 0, 0, 255], topright: [0, 255, 0, 255], botleft: [0, 0, 255, 255], botright: [255, 255, 0, 255] }, shape);
  assert.ok(!/error/.test(text), shape);
});

test('texture_url on wasm over WebGL1 gives the same colours', { skip: !chrome }, async () => {
  const a = await runExample('texture_url', 'wasm', { webgl1: true });
  assert.ok(a.hasCtx, `the dumped page carried no data-ctx attribute, so the getContext shim never ran (${a.shape})`);
  assert.ok(/webgl2:denied,webgl:true/.test(a.ctx), `expected a WebGL1 context, got ${JSON.stringify(a.ctx)}; ${a.shape}`);
  assert.ok(/^topleft 255,0,0,255$/m.test(a.text) && /^botright 255,255,0,255$/m.test(a.text), a.text);
});

test('texture_url on the js backend too (the nearest filter used to be reset to linear when the image arrived)', { skip: !chrome }, async () => {
  const { text, shape } = await runExample('texture_url', 'js');
  assert.ok(/^topleft 255,0,0,255$/m.test(text) && /^botright 255,255,0,255$/m.test(text) && /^botleft 0,0,255,255$/m.test(text), shape);
});

for (const backend of ['wasm', 'js']) {
  test(`Restart (Run click) stops the previous animation loop on ${backend}`, { skip: !chrome }, () => {
    const out = mkdtempSync(join(tmpdir(), 'ruu-gl-'));
    execFileSync('node', [ruu, 'build', new URL('../examples/gl/cube3d.ruu', import.meta.url).pathname, `--backend=${backend}`, '--target=html', `--out=${out}`]);
    const h = readFileSync(join(out, 'program.html'), 'utf8'); const k = h.indexOf('<head>') + 6;
    const count = `<script>window.__n = 0; window.requestAnimationFrame = (f) => setTimeout(() => { window.__n++; f(performance.now()); }, 16);
const mark = (name) => { const n = window.__n; window['__' + name] = n; };
const rate = (a, b) => (window['__' + b] - window['__' + a]);
setTimeout(() => mark('a'), 3000); setTimeout(() => mark('b'), 4000);
setTimeout(() => document.getElementById('run').click(), 5000);
setTimeout(() => mark('c'), 7000); setTimeout(() => mark('d'), 8000);
setInterval(() => { document.documentElement.dataset.rate = rate('a', 'b') + ',' + rate('c', 'd'); }, 200);</script>`;
    const page = join(out, 'restart.html');
    writeFileSync(page, h.slice(0, k) + count + h.slice(k));
    const r = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--virtual-time-budget=12000', '--window-size=600,500', '--dump-dom', `file://${page}`], { encoding: 'utf8', timeout: 60000 });
    const m = /data-rate="(\d+),(\d+)"/.exec(r.stdout);
    assert.ok(m, 'no rate recorded');
    const [before, after] = [Number(m[1]), Number(m[2])];
    assert.ok(before > 20, `loop did not run before the click (${before} frames/s)`);
    // one loop: about the same frame count per second before and after; two loops would double it
    assert.ok(after < before * 1.4, `frames per second went from ${before} to ${after} after Run: the old loop is still running`);
  });
}
