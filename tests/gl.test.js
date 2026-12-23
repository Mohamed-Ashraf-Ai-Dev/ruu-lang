// RATIO-GAP: it runs at the browser's default ratio 1 and reads the screenshot in the device pixels
// of a fixed window, so a scene that drew at a third of its size would still pass it. The GL surface's
// ratio contract is measured by tests/gl_dpr_probe.test.js at 1, 2, 3, 1.5 and 1.25; bringing these
// example scenes to 2 and 3 means scaling every screenshot coordinate by the ratio, and is the work
// this row still owes.
// Browser tests for the gl libraries: build each example to html, load it in headless Chrome
// with software WebGL, and check pixel values the program read back from the framebuffer
// (gl::pixel_text). Skipped when no Chrome is found. Run: node --test tests/gl.test.js
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireWebGL } from './_chrome_page.mjs';

const chrome = ['google-chrome', 'chromium', 'chromium-browser'].find((c) => spawnSync(c, ['--version']).status === 0);

// The same guard the wasm twin carries: this file launches with angle over swiftshader, so it usually
// survives a box that blocks hardware GL - but when it does not, the failure should name the missing
// context rather than arrive as one assertion error per scene.
before(async () => { if (chrome) await requireWebGL(); });
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function runExample(name) {
  const out = mkdtempSync(join(tmpdir(), 'ruu-gl-'));
  execFileSync('node', [ruu, 'build', new URL(`../examples/gl/${name}.ruu`, import.meta.url).pathname, '--backend=js', '--target=html', `--out=${out}`]);
  const r = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--virtual-time-budget=3000', '--window-size=600,500', `--screenshot=${join(out, 'shot.png')}`, '--dump-dom', `file://${join(out, 'program.html')}`], { encoding: 'utf8', timeout: 60000 });
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.stdout);
  assert.ok(m, 'no output box in the dumped page');
  const text = m[1].replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const px = {};
  for (const line of text.split('\n')) {
    const g = /^(\w[\w-]*) (\d+),(\d+),(\d+),(\d+)$/.exec(line.trim());
    if (g) px[g[1]] = g.slice(2).map(Number);
  }
  const grid = [...text.matchAll(/^grid (\d+),(\d+) (\d+),(\d+),(\d+),\d+$/gm)].map((g) => g.slice(1, 6).map(Number));
  return { text, px, grid, png: () => decodePng(readFileSync(join(out, 'shot.png'))) };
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

test('triangle: clear colour and an interpolated corner', { skip: !chrome }, () => {
  const { text, px } = runExample('triangle');
  assert.deepEqual(px.corner, [0, 0, 51, 255]);
  assert.ok(px.center[0] > 40 && px.center[1] > 40 && px.center[2] > 40, text);
});

test('cube3d: lit red cube, green sphere, textured floor, background', { skip: !chrome }, () => {
  const { text, px } = runExample('cube3d');
  assert.deepEqual(px.bg, [20, 23, 36, 255]);
  assert.ok(px['cube-face'][0] > 100 && px['cube-face'][1] < 60 && px['cube-face'][2] < 60, text);
  assert.ok(px.ball[1] > 120 && px.ball[0] < 90, text);
  assert.ok(px.floor[0] > 200 && px.floor[1] > 200, text);
  assert.ok(!/error/.test(text), text);
});

test('sprites2d: tiles, sprite, translucent rect, batching', { skip: !chrome }, () => {
  const { text, px } = runExample('sprites2d');
  assert.deepEqual(px.brick, [170, 70, 50, 255]);
  assert.deepEqual(px.water.slice(0, 3), [40, 110, 200]);
  assert.deepEqual(px.hero, [250, 200, 60, 255]);
  assert.ok(px.shade[1] < px.grass[1] && px.shade[1] > 20, text);
  assert.ok(/draws [1-6]\b/.test(text), text);
});

test('offscreen: render target drawn into, then sampled as a sprite', { skip: !chrome }, () => {
  const { text, px } = runExample('offscreen');
  const c = px['target-center'];
  assert.ok(c[2] > 120 && c[0] < 80, text);                       // lit blue cube
  assert.deepEqual(px['target-corner'], [51, 0, 77, 255]);          // the target's clear colour
  assert.deepEqual(px['screen-copy'], c);                            // same pixel after the sprite pass
  assert.ok(Math.abs(px['screen-tint'][1] - c[1] / 2) <= 1 && Math.abs(px['screen-tint'][2] - c[2] / 2) <= 1, text);
  assert.ok(!/gl: /.test(text), text);
});

test('offscreen: the screenshot shows the target upright, a tinted copy and a mirrored copy', { skip: !chrome }, () => {
  const { text, grid, png } = runExample('offscreen');
  assert.equal(grid.length, 81, text);
  const img = png();
  // find the first sprite: its top-left pixel is the first one of the target's clear colour 51,0,77
  let ox = -1, oy = -1;
  for (let y = 0; y < img.h && ox < 0; y++) for (let x = 0; x < img.w; x++) { if (img.at(x, y).join() === '51,0,77') { ox = x - 10; oy = y - 10; break; } }
  assert.ok(ox >= 0, 'no canvas found in the screenshot');
  if (process.env.GL_DEBUG) console.log('canvas origin', ox, oy, img.w, img.h);
  const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  // the 81 read-back pixels of the target (y from the bottom) match the first sprite (y from the top)
  let hits = 0;
  for (const [gx, gy, r, g, b] of grid) if (near(img.at(ox + 10 + gx, oy + 10 + (127 - gy)), [r, g, b], 3)) hits++;
  assert.ok(hits >= 79, `target vs sprite: ${hits}/81 sample pixels match`);
  // the tinted copy is the first one with g and b halved; the third is its mirror image
  let tintBad = 0, mirrorBad = 0, cube = 0;
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const a = img.at(ox + 10 + x, oy + 10 + y), t = img.at(ox + 150 + x, oy + 10 + y), m = img.at(ox + 290 + 127 - x, oy + 10 + y);
    if (!near(t, [a[0], a[1] / 2, a[2] / 2], 3)) tintBad++;
    if (!near(m, a, 2)) mirrorBad++;
    if (a[2] > 100) cube++;
  }
  assert.ok(tintBad < 50, `tint differs on ${tintBad} pixels`);
  assert.ok(mirrorBad < 50, `mirror differs on ${mirrorBad} pixels`);
  assert.ok(cube > 2000 && cube < 8000, `cube covers ${cube} pixels`);
  // upright: the lighter top face is above the darker front face (rows near the top of the cube are lighter)
  const col = 10 + 64; let first = -1;
  for (let y = 0; y < 128 && first < 0; y++) if (img.at(ox + col, oy + 10 + y)[2] > 100) first = y;
  assert.ok(img.at(ox + col, oy + 10 + first + 4)[2] > img.at(ox + col, oy + 10 + first + 40)[2], 'top face should be brighter than the front face');
  // nothing is drawn below the sprites
  for (let x = 0; x < 500; x += 7) assert.deepEqual(img.at(ox + x, oy + 200), [0, 0, 0]);
});

test('input: synthetic pointer and key events reach the Ruu loop', { skip: !chrome }, async () => {
  // Real-time DevTools run (not --virtual-time-budget): headless Chrome with swiftshader can stop
  // delivering animation frames under a virtual time budget, which starves the Ruu loop (rAF) and
  // leaves the output empty. Here the events are sent once the canvas exists, and the page is read
  // until all four lines appear or a 15 s real-time deadline passes.
  const out = mkdtempSync(join(tmpdir(), 'ruu-gl-'));
  execFileSync('node', [ruu, 'build', new URL('../examples/gl/input.ruu', import.meta.url).pathname, '--backend=js', '--target=html', `--out=${out}`]);
  const { withPage, sleep } = await import('./chrome_driver.mjs');
  const wanted = ['key ArrowRight down', 'space pressed', 'pointer at 160.0,120.0', 'click at 160.0,120.0'];
  const args = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'];
  const read = "(document.getElementById('out') || { textContent: '' }).textContent";
  let text = '';
  await withPage(`file://${join(out, 'program.html')}`, async (page) => {
    for (let i = 0; i < 150 && !(await page.ev("!!document.querySelector('canvas')")); i++) await sleep(100);
    await sleep(300);
    await page.ev(`(() => { const c = document.querySelector('canvas'); const r = c.getBoundingClientRect();
      const ev = (t, o) => c.dispatchEvent(new PointerEvent(t, Object.assign({ bubbles: true, clientX: r.left + 160, clientY: r.top + 120, buttons: 1 }, o)));
      ev('pointermove', { buttons: 0 }); ev('pointerdown', {}); ev('pointerup', { buttons: 0 });
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight' }));
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' })); })()`);
    for (let i = 0; i < 150; i++) {
      text = await page.ev(read);
      if (wanted.every((w) => text.includes(w))) break;
      await sleep(100);
    }
  }, { width: 800, height: 600, dpr: 1, args });
  for (const want of wanted) assert.ok(text.includes(want), `missing "${want}" in:\n${text}`);
});
