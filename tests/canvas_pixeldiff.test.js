// RATIO-GAP: it runs at ratio 1. What it measures is that the js and wasm backends produce the same
// PNG for the same scene, and the ratio is the axis the two are not compared on: a defect that both
// backends share would pass here at any ratio. The scene it uses is run at 1, 2, 3 and 1.5 by
// tests/canvas_sink_pixels.test.js, which is where the ratio is a dimension rather than a constant.
// js vs wasm: the same canvas scene, built for both backends, run in headless Chrome, must
// produce the same PNG (compared byte for byte) and not a blank one. Each scene prints its
// canvas as a PNG data URL. Needs zig (RUU_ZIG) and google-chrome; skips when missing.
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

// WHY THIS NO LONGER USES --dump-dom. The budget was a wall-clock guess, and the page reaches its
// output through an off-thread wasm compile and instantiate, which consume no virtual time - so the
// dump could land before the program had run at all. Run 50107004851 lane 3 is exactly that: this
// file's first scene failed with `wasm: no PNG in output: ` and an empty box, while the same file ran
// 3/3 in 31.7 s on the same tree forty minutes earlier. tests/_chrome_page.mjs waits for the marker
// the page itself sets, which is the completion signal rather than a guess at one.
const render = async (src, backend) => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-pd-'));
  const b = spawnSync(process.execPath, [cli, 'build', join(root, src), `--backend=${backend}`, '--target=html', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const r = await dumpPageWhenReady('file://' + join(out, 'program.html'), { deadlineMs: 30000 });
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.html);
  const text = (m ? m[1] : '').replace(/<[^>]+>/g, '');
  const u = /PNG data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(text);
  assert.ok(u, `${backend}: no PNG in output: ${text.slice(0, 300)}; page ready=${r.ready} after ${r.elapsedMs} ms` +
    `${r.boot ? `, boot "${r.boot}"` : ''}${r.error ? `, error ${r.error}` : ''}`);
  return Buffer.from(u[1], 'base64');
};

// Decode an 8-bit RGBA/RGB non-interlaced PNG to raw pixels, to count non-background pixels.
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

for (const [name, src] of [['A clip, gradients, transforms, text shadow', 'examples/canvas/diff_a.ruu'], ['B text and shadows', 'examples/canvas/diff_b.ruu'], ['C pattern, images, conic gradient, skew', 'examples/canvas/diff_c.ruu']]) {
  test(`canvas pixel diff js vs wasm: ${name}`, { skip: !(zig && chrome), timeout: 120000 }, async () => {
    const js = await render(src, 'js'), wasm = await render(src, 'wasm');
    const a = decode(js), b = decode(wasm);
    assert.equal(a.w, 480); assert.equal(a.h, 320);
    assert.deepEqual([b.w, b.h], [480, 320]);
    let diff = 0, ink = 0;
    const bg = [a.px[0], a.px[1], a.px[2]];
    for (let i = 0; i < a.px.length; i += a.ch) {
      if (a.px[i] !== b.px[i] || a.px[i + 1] !== b.px[i + 1] || a.px[i + 2] !== b.px[i + 2] || (a.ch === 4 && a.px[i + 3] !== b.px[i + 3])) diff++;
      if (a.px[i] !== bg[0] || a.px[i + 1] !== bg[1] || a.px[i + 2] !== bg[2]) ink++;
    }
    assert.ok(ink > 5000, `scene looks blank (${ink} non-background pixels)`);
    assert.equal(diff, 0, `${diff} of ${a.w * a.h} pixels differ`);
  });
}
