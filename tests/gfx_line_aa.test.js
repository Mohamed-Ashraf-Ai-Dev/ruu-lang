import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A line is judged by the pixels it leaves, not by the pixels it claims: the canvas is black and
// the line white, so a pixel's value IS its coverage. gfx::line used to call plot() with a coverage
// of 255 on every pixel it stepped through, which draws a staircase and blends nothing; the count
// below is 0 on that tree and more than 0 on this one, which is the difference the test exists for.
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
  // grayscale: the canvas is black, the line white, so any channel is the coverage
  const px = (x, y) => nums[(y * w + x) * 3];
  return { w, h, px };
}

test('a 1px diagonal blends: a column of a 45-degree-ish line is a ramp, not a single pixel', () => {
  const { px } = render('gfx_line_aa.ruu', 'line_aa.ppm');
  let blended = 0;
  let columns = 0;
  let gaps = 0;
  let weight = [];
  for (let x = 10; x <= 190; x++) {
    let sum = 0;
    let seen = false;
    for (let y = 0; y < 130; y++) {
      const v = px(x, y);
      if (v === 0) continue;
      seen = true;
      sum += v;
      if (v > 0 && v < 255) blended++;
    }
    if (!seen) gaps++;
    columns++;
    weight.push(sum);
  }
  assert.equal(gaps, 0, 'the line has a pixel in every column it spans');
  assert.ok(blended >= 100,
    `a diagonal must leave blended pixels along its edge; found ${blended} over ${columns} columns`);
  // The stroke is one pixel wide, so the coverage in a column sums to about one pixel.
  const mid = weight.slice(20, weight.length - 20);
  const avg = mid.reduce((a, b) => a + b, 0) / mid.length;
  assert.ok(avg > 255 * 0.75 && avg < 255 * 1.35,
    `a 1px stroke carries about one pixel of weight per column; the mean is ${avg.toFixed(1)} of 255`);
});

test('a 5px stroke is one stroke: solid core, soft edges, five pixels across', () => {
  const { px } = render('gfx_stroke_aa.ruu', 'thick.ppm');
  // A column in the middle of the run: count the pixels at half coverage or more.
  const x = 100;
  const profile = [];
  for (let y = 0; y < 130; y++) profile.push(px(x, y));
  const wide = profile.filter((v) => v >= 128).length;
  const soft = profile.filter((v) => v > 0 && v < 255).length;
  const solid = profile.filter((v) => v === 255).length;
  assert.ok(wide >= 4 && wide <= 6, `a 5px stroke is 5 pixels wide at half coverage; measured ${wide}`);
  assert.ok(solid >= 3, `the middle of a 5px stroke is opaque; ${solid} solid pixels`);
  assert.ok(soft >= 2, `both sides of the stroke are anti-aliased; ${soft} blended pixels in the column`);
});
