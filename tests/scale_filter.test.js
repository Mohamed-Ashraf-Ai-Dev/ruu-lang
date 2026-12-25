import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { srgbToLinear01 } from './helpers/ink.js';

// THE FILTERED MAGNIFICATION, GRADED PER PIXEL AGAINST A BILINEAR REFERENCE, NOT BY COUNTING VALUES.
//
// Tile 5 counts 8 distinct values over a two-tone source and compares that set against an encoded-space
// interpolation. A set cannot say whether a destination pixel got the right WEIGHT: a filter with its taps
// swapped, or its fraction taken from the wrong axis, produces the same small set in different places. So
// the probe blits a 12x12 source with a different value in every cell to 3x, prints all 1296 destination
// pixels, and this file recomputes each one from the source.
//
// THE TOLERANCE IS TWO LEVELS, stated before the numbers: the engine's taps are 8-bit fixed point and the
// mix runs through two tables (encoded -> 16-bit light, 12-bit light -> encoded), so a correct bilinear
// lands within a level of the float answer and two is room for the table ends.
// Measured on main 95346151: worst 1 level over 3888 channel samples, 3801 exact and 87 one level off.
//
// THE REFERENCE FOLLOWS THE ENGINE'S OWN SAMPLING RULE - destination pixel centre in 16.16 fixed point,
// taps from the two neighbours it falls between, clamped at the edges - because the question here is the
// FILTER's arithmetic (weights, light space, clamping), not the sampling positions. Those are graded
// separately by tests/scale4x.test.js, which measures the whole integer mapping row by row.
const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-scale-filter-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const SW = 12, SH = 12, DW = 36, DH = 36;
const TOLERANCE = 2;

// THIS FILE KEEPS THE LIGHT CURVE, deliberately, and it is the one caller that must: resampling is a
// different question from coverage. blit_scaled asks what colour lies between two samples, and that is
// mixed in linear light; coverage asks what an 8-bit surface does with a value, and that is the encoded
// lerp. tests/helpers/ink.js states both units so the two cannot be confused for one another.
//
// The sRGB inverse lives in one place, tests/helpers/ink.js, and tests/ink_light_parity.test.js holds
// that copy against the Ruu one. This file carried a third copy of the curve, and
// tests/srgb_decode_sites.test.js correctly counted it as a decoder of sRGB: a measurement that
// re-implements the curve is a decoder whether or not it means to be.
const lin = srgbToLinear01;
const enc = (v) => {
  const x = Math.max(0, Math.min(1, v));
  return (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) * 255;
};
const srcAt = (x, y) => {
  const v = ((x * 21 + y * 34) % 200) + 20;
  return [v, 255 - v, (v * 3) % 256];
};

function build(moduleRoot, name) {
  const shim = join(dir, 'shim_env.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [ruu, 'build', join(root, 'tests/scale_filter/main.ruu'),
    '--backend=llvm', `--link=${shim}`, '--cap=env', `--module-root=${moduleRoot}`, `--out=${out}`],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
}

function grade(stdout) {
  const got = new Map();
  for (const line of stdout.split('\n')) {
    const m = /^i=(\d+) j=(\d+) r=(\d+) g=(\d+) b=(\d+)$/.exec(line.trim());
    if (m) got.set(`${m[1]},${m[2]}`, [Number(m[3]), Number(m[4]), Number(m[5])]);
  }
  let worst = { d: -1 };
  let samples = 0, exact = 0;
  for (let j = 0; j < DH; j += 1) {
    const fy = Math.floor(((2 * j + 1) * SH * 32768) / DH) - 32768;
    let y0 = fy >> 16, ty = (fy >> 8) & 255;
    if (y0 < 0) { y0 = 0; ty = 0; }
    if (y0 > SH - 1) { y0 = SH - 1; ty = 0; }
    const y1 = Math.min(y0 + 1, SH - 1);
    for (let i = 0; i < DW; i += 1) {
      const fx = Math.floor(((2 * i + 1) * SW * 32768) / DW) - 32768;
      let x0 = fx >> 16, tx = (fx >> 8) & 255;
      if (x0 < 0) { x0 = 0; tx = 0; }
      if (x0 > SW - 1) { x0 = SW - 1; tx = 0; }
      const x1 = Math.min(x0 + 1, SW - 1);
      const p00 = srcAt(x0, y0), p10 = srcAt(x1, y0), p01 = srcAt(x0, y1), p11 = srcAt(x1, y1);
      const px = got.get(`${i},${j}`);
      assert.ok(px, `the probe printed destination pixel ${i},${j}`);
      for (let ch = 0; ch < 3; ch += 1) {
        const w00 = (255 - tx) * (255 - ty), w10 = tx * (255 - ty);
        const w01 = (255 - tx) * ty, w11 = tx * ty;
        const L = (lin(p00[ch]) * w00 + lin(p10[ch]) * w10 + lin(p01[ch]) * w01 + lin(p11[ch]) * w11) / (255 * 255);
        const want = Math.round(enc(L));
        const d = Math.abs(px[ch] - want);
        samples += 1;
        if (d === 0) exact += 1;
        if (d > worst.d) worst = { d, i, j, ch, got: px[ch], want };
      }
    }
  }
  return { worst, samples, exact };
}

function assertBilinearInLight(g) {
  assert.equal(g.samples, DW * DH * 3, 'every destination channel was graded: ' + g.samples);
  assert.ok(g.worst.d <= TOLERANCE,
    `the filtered blit must hold to ${TOLERANCE} levels of a bilinear in light; worst was ${g.worst.d} at ${JSON.stringify(g.worst)}`);
  assert.ok(g.exact >= g.samples * 0.9, `at least nine samples in ten exact; ${g.exact} of ${g.samples}`);
}

test('the filtered-scale probe has what it needs to run', () => {
  assert.ok(ZIG, 'set RUU_ZIG: without a zig binary the filtered-scale probe cannot run, and a check that cannot run must not report as passed');
});

test('blit_scaled_filtered is a bilinear interpolation in linear light, per pixel', () => {
  assertBilinearInLight(grade(build(join(root, 'engine/gpu'), 'sf')));
});

// THE MUTATION IS PART OF THE TEST: mixing the four encoded taps directly is the defect this axis exists to
// catch - it is what the module's own comment records as the 52-level error at the dark end. The rule above
// must reject it.
test('the mutation the rule must catch: mixing encoded taps instead of light is rejected', () => {
  const mod = join(dir, 'gpu-mutated');
  cpSync(join(root, 'engine/gpu'), mod, { recursive: true });
  const gfx = join(mod, 'gfx.llvm.ruu');
  const src = readFileSync(gfx, 'utf8');
  const from = '  let l = ((lin_of[c00] as int64) * w00 + (lin_of[c10] as int64) * w10 + (lin_of[c01] as int64) * w01 + (lin_of[c11] as int64) * w11 + 32512) / 65025;\n  return enc_of[(l >> 4) as uint64];';
  assert.equal(src.split(from).length - 1, 1, 'bilin_channel is still the body this mutation targets');
  writeFileSync(gfx, src.replace(from, '  return (((c00 as int64) * w00 + (c10 as int64) * w10 + (c01 as int64) * w01 + (c11 as int64) * w11 + 32512) / 65025) as uint32;'));
  const g = grade(build(mod, 'sf-mutated'));
  assert.throws(() => assertBilinearInLight(g), /hold to 2 levels|nine samples in ten/,
    'the encoded mix must be rejected by the same rule that accepts the real tree; worst was ' + JSON.stringify(g.worst));
});
