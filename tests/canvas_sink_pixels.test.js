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
import { dumpPageWhenReady } from './_chrome_page.mjs';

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


const scene = async (backend) => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-sink-'));
  const b = spawnSync(process.execPath, [cli, 'build', join(root, 'tests/canvas_sink/two_sinks.ruu'), `--backend=${backend}`, '--target=html', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const r = await dumpPageWhenReady('file://' + join(out, 'program.html'), { deadlineMs: 30000 });
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.html);
  const text = (m ? m[1] : '').replace(/<[^>]+>/g, '');
  const grab = (k) => {
    const u = new RegExp(k + ' data:image\\/png;base64,([A-Za-z0-9+/=]+)').exec(text);
    assert.ok(u, `${backend}: no ${k}: ${text.slice(0, 300)}; page ready=${r.ready}` +
      `${r.boot ? `, boot "${r.boot}"` : ''}${r.error ? `, error ${r.error}` : ''}`);
    return decode(Buffer.from(u[1], 'base64'));
  };
  return { A: grab('PNG_A'), B: grab('PNG_B') };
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

for (const backend of ['js', 'wasm']) {
  test(`canvas sink: the batching sink draws what the fillRect sink draws (${backend})`, { skip: !(zig && chrome), timeout: 120000 }, async () => {
    const { A, B } = await scene(backend);
    const d = diff(A, B);
    // The scene has to have drawn something, or "identical" would be two blank canvases.
    assert.ok(d.ink > 1500, `the scene looks blank: ${d.ink} non-background pixels`);
    assert.equal(d.n, 0, `${d.n} of ${A.w * A.h} pixels differ, worst channel ${d.worst}`);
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
