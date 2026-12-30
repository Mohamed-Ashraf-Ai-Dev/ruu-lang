import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { coverage01 as cov } from './helpers/ink.js';

// A line is judged by the pixels it leaves, not by the pixels it claims: the canvas is black and
// the line white, so a pixel's value IS its coverage - after the sRGB encode, because coverage is
// blended in linear light (gfx::blend). So every measurement below decodes the pixel back to
// coverage before counting, which keeps these numbers meaningful whatever the blend space is.
const dir = mkdtempSync(join(tmpdir(), 'ruu-line-aa-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

function render(program, out) {
  const r = spawnSync(process.execPath, [RUU, 'run', `examples/gfx/${program}`, `--fs-root=${dir}`],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const text = readFileSync(join(dir, out), 'utf8');
  const lines = text.trim().split('\n');
  assert.equal(lines[0], 'P3', 'the PPM is plain text');
  const [w, h] = lines[1].trim().split(/\s+/).map(Number);
  assert.equal(lines[2].trim(), '255');
  const nums = lines.slice(3).join(' ').trim().split(/\s+/).map(Number);
  assert.equal(nums.length, w * h * 3, 'one triple per pixel');
  const px = (x, y) => nums[(y * w + x) * 3];
  return { w, h, px };
}

// cov() turns a stored byte back into the coverage the pixel was drawn at; it lives in
// tests/helpers/ink.js because every ink measurement in this suite needs the same unit. White ink on a
// black canvas, which is what these probes draw, is coverage = v/255 - the surface composites coverage
// in the encoded values it stores, so the decode is linear in the byte, not through the sRGB inverse.

test('a 1px diagonal blends: a column of a 45-degree-ish line is a ramp, not a single pixel', () => {
  const { px } = render('gfx_line_aa.ruu', 'line_aa.ppm');
  let blended = 0;
  let gaps = 0;
  const weight = [];
  for (let x = 10; x <= 190; x++) {
    let sum = 0;
    let seen = false;
    for (let y = 0; y < 130; y++) {
      const v = px(x, y);
      if (v === 0) continue;
      seen = true;
      sum += cov(v);
      if (v > 0 && v < 255) blended++;
    }
    if (!seen) gaps++;
    weight.push(sum);
  }
  assert.equal(gaps, 0, 'the line has a pixel in every column it spans');
  assert.ok(blended >= 100,
    `a diagonal must leave blended pixels along its edge; found ${blended} over ${weight.length} columns`);
  // The stroke is one pixel wide, so the coverage in a column sums to about one pixel.
  const mid = weight.slice(20, weight.length - 20);
  const avg = mid.reduce((a, b) => a + b, 0) / mid.length;
  assert.ok(avg > 0.75 && avg < 1.35,
    `a 1px stroke carries about one pixel of coverage per column; the mean is ${avg.toFixed(3)}`);
});

test('a 5px stroke is one stroke: solid core, soft edges, five pixels across', () => {
  const { px } = render('gfx_stroke_aa.ruu', 'thick.ppm');
  const x = 100;
  const profile = [];
  for (let y = 0; y < 130; y++) profile.push(cov(px(x, y)));
  const wide = profile.filter((c) => c >= 0.5).length;
  const soft = profile.filter((c) => c > 0 && c < 1).length;
  const solid = profile.filter((c) => c >= 0.99).length;
  assert.ok(wide >= 4 && wide <= 6, `a 5px stroke is 5 pixels wide at half coverage; measured ${wide}`);
  assert.ok(solid >= 3, `the middle of a 5px stroke is opaque; ${solid} solid pixels`);
  assert.ok(soft >= 2, `both sides of the stroke are anti-aliased; ${soft} blended pixels in the column`);
});
