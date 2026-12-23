// The drawing seam, in a page: font:: draws the same text into two canvases, once through the
// fillRect reference sink and once through the batching BufferSink, and the two images must be
// pixel for pixel the same on both backends. The batching sink is the one that ships, so this is
// the measurement that keeps it honest against the simple implementation rather than a claim that
// they agree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { dumpPageWhenReady, GL_ARGS } from './_chrome_page.mjs';
import { RATIOS, FRACTIONAL_RATIOS, ratioName, chromeArgsForRatio } from './_render_ratios.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = process.env.RUU_ZIG ? have(process.env.RUU_ZIG, ['version']) : have('zig', ['version']);
const chrome = have('google-chrome', ['--version']);

const decode = (png) => {
  let p = 8, w = 0, h = 0, ch = 4; const idat = [];
  while (p < png.length) {
    const len = png.readUInt32BE(p), type = png.toString('latin1', p + 4, p + 8), d = png.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ch = d[9] === 6 ? 4 : 3; assert.equal(d[8], 8); assert.equal(d[12], 0); }
    if (type === 'IDAT') idat.push(d);
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * ch, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[y * stride + x - ch] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= ch && y ? px[(y - 1) * stride + x - ch] : 0;
      let v = row[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = v & 255;
    }
  }
  return { w, h, ch, px };
};


// The ratio is not decoration: the host composes it into the context, so a canvas has a logical size
// and a backing store that is that size times the ratio. The reference sink draws in logical
// coordinates and the browser scales; the batching sink owns device pixels and has to do that
// multiplication itself. At ratio 1 the two agree whether or not it does - which is why the ratio-2
// run is the one that means something, and why the suite was missing the case that matters.
// Build once per backend, then run the same page at each ratio: the ratio is a property of the
// screen, not of the build, so building it again would only make the test slower.
const built = new Map();
const build = (backend, fixture = 'tests/canvas_sink/two_sinks.ruu') => {
  const key = backend + '|' + fixture;
  if (built.has(key)) return built.get(key);
  const out = mkdtempSync(join(tmpdir(), 'ruu-sink-'));
  const b = spawnSync(process.execPath, [cli, 'build', join(root, fixture), `--backend=${backend}`, '--target=html', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  built.set(key, out);
  return out;
};

const scene = async (backend, dpr, fixture) => {
  const out = build(backend, fixture);
  const args = chromeArgsForRatio(dpr, GL_ARGS);
  const r = await dumpPageWhenReady('file://' + join(out, 'program.html'), { deadlineMs: 30000, args });
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.html);
  const text = (m ? m[1] : '').replace(/<[^>]+>/g, '');
  const grab = (k) => {
    const u = new RegExp(k + ' data:image\\/png;base64,([A-Za-z0-9+/=]+)').exec(text);
    assert.ok(u, `${backend}: no ${k}: ${text.slice(0, 300)}; page ready=${r.ready}` +
      `${r.boot ? `, boot "${r.boot}"` : ''}${r.error ? `, error ${r.error}` : ''}`);
    return decode(Buffer.from(u[1], 'base64'));
  };
  const simple = /simple=(\d+)/.exec(text);
  assert.ok(simple, `${backend} at ratio ${dpr}: the counter is missing: ${text.slice(0, 300)}`);
  return { A: grab('PNG_A'), B: grab('PNG_B'), simple: Number(simple[1]) };
};

// How many pixels of `b` disagree with `a`, and how far apart the worst channel is. A count, not a
// boolean: "the two sinks agree" is a number a reader can check against a later change.
const diff = (a, b) => {
  assert.deepEqual([b.w, b.h], [a.w, a.h], 'the two canvases are not the same size');
  let n = 0, worst = 0;
  const bg = [a.px[0], a.px[1], a.px[2]];
  let ink = 0;
  for (let i = 0; i < a.px.length; i += a.ch) {
    let d = 0;
    for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(a.px[i + k] - b.px[i + k]));
    if (d) { n++; if (d > worst) worst = d; }
    if (a.px[i] !== bg[0] || a.px[i + 1] !== bg[1] || a.px[i + 2] !== bg[2]) ink++;
  }
  return { n, worst, ink };
};

for (const backend of ['js', 'wasm']) for (const dpr of RATIOS) {
  test(ratioName(`canvas sink: the batching sink draws what the fillRect sink draws (${backend})`, dpr), { skip: !(zig && chrome), timeout: 120000 }, async () => {
    const { A, B, simple } = await scene(backend, dpr);
    const d = diff(A, B);
    // The scene has to have drawn something, or "identical" would be two blank canvases.
    assert.ok(d.ink > 1500, `the scene looks blank: ${d.ink} non-background pixels`);
    // At ratio 2 the backing store is four times the pixels, so a comparison that silently ran at
    // ratio 1 would still say "0 of 57600" and mean nothing about the case it claims to cover.
    assert.equal(A.w * A.h, 480 * 120 * dpr * dpr, `the page did not run at ratio ${dpr}: ${A.w}x${A.h}`);
    assert.equal(simple, 0, `the sink drew through the reference path at a whole-number ratio ${dpr}`);
    // A whole-number ratio batches exactly. The remaining difference is the browser's premultiplied
    // 8-bit compositing against plain integer arithmetic on PARTIALLY covered pixels, and it is one
    // unit: a sink that dropped coverage would be 190 out on the ramp, which this catches.
    assert.ok(d.worst <= 1, `${d.n} of ${A.w * A.h} pixels differ, worst channel ${d.worst}`);
    // And coverage travels: along the ramp the pixel at cover 200 must sit far closer to the ink
    // colour than the pixel at cover 20. A sink that ignored cover would draw them the same.
    const at = (I, x, y) => { const i = (y * I.w + x) * I.ch; return [I.px[i], I.px[i + 1], I.px[i + 2]]; };
    const ink = [250, 245, 235], bg = [59, 111, 212];
    const dist = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]);
    const hi = at(B, (16 + 200) * dpr, 96 * dpr), lo = at(B, (16 + 20) * dpr, 96 * dpr);
    assert.ok(dist(hi, ink) < dist(lo, ink) - 100, `coverage did not travel: cover 200 is ${dist(hi, ink)} from the ink colour and cover 20 is ${dist(lo, ink)}`);
    assert.ok(dist(lo, bg) < dist(lo, ink), 'cover 20 is closer to the ink colour than to the background, so the low end of the ramp is wrong');
  });
}

// The ratio a Windows display or a zoomed browser reports is not a whole number. The sink does not
// batch there - a logical pixel covers a fractional device area and a block cannot antialias - it
// draws through the reference path and says so. This asserts both halves: the pictures are equal
// (trivially, they are the same code) and the counter names it, so a caller can see the speed change.
for (const dpr of FRACTIONAL_RATIOS) {
  test(ratioName('canvas sink: a fractional ratio draws through the reference path and says so', dpr), { skip: !(zig && chrome), timeout: 120000 }, async () => {
    const { A, B, simple } = await scene('js', dpr);
    assert.equal(A.w * A.h, 480 * 120 * dpr * dpr, `the page did not run at ratio ${dpr}: ${A.w}x${A.h}`);
    assert.equal(simple, 1, `ratio ${dpr} did not report that it drew through the reference path`);
    const d = diff(A, B);
    assert.equal(d.n, 0, `${d.n} of ${A.w * A.h} pixels differ through the reference path, worst channel ${d.worst}`);
  });
}

// A comparison that cannot go red is not a comparison, so this proves it can: one position, one
// unit, and the diff has to see it. It proves the COMPARATOR - that a single pixel a single unit
// out is counted - not that either sink draws correctly; the scene test above is what says that.
test('canvas sink: the comparison counts one pixel one unit out', () => {
  const px = Buffer.alloc(4 * 8 * 8);
  for (let i = 0; i < px.length; i++) px[i] = (i * 7) & 255;
  const a = { w: 8, h: 8, ch: 4, px };
  const b = { w: 8, h: 8, ch: 4, px: Buffer.from(px) };
  assert.equal(diff(a, b).n, 0, 'a copy of an image must not differ from it');
  b.px[(3 * 8 + 5) * 4 + 1] += 1; // row 3, column 5, green channel, one unit
  const d = diff(a, b);
  assert.equal(d.n, 1, 'one pixel one unit out must count as one');
  assert.equal(d.worst, 1, 'and the worst channel must be one');
});

// THE FLUSH IS NOT OPTIONAL, AND THIS IS THE CASE THAT SAYS SO. two_sinks_no_flush.ruu is the scene
// above with the two sink_flush calls removed: the reference sink draws as it goes, the batching sink
// holds its pixels, and the ramp and the translucent span never reach the canvas. This test requires
// that difference to still be there, so a future change that makes the sink flush itself shows up as
// this test failing rather than as a comment nobody reads - and so nobody "tidies away" the flush.
test('canvas sink: without the flush the batching sink keeps its pixels, and it shows', { skip: !(zig && chrome), timeout: 120000 }, async () => {
  const { A, B } = await scene('js', 1, 'tests/canvas_sink/two_sinks_no_flush.ruu');
  const d = diff(A, B);
  assert.ok(d.n >= 400, `the missing flush cost only ${d.n} pixels, so this case no longer records what it was written for`);
  assert.ok(d.worst >= 100, `the missing flush cost at most ${d.worst} on a channel, which is not the ramp going missing`);
});
