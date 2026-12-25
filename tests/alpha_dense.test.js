import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// COVERAGE IS LINEAR IN THE ENCODED VALUES THE SURFACE STORES, GRADED ON EVERY COVERAGE VALUE.
//
// This file held the opposite rule until 25 Dec, and it held it correctly for the model the tree had
// then: gfx::blend mixed in linear light, so every partially covered pixel came out lighter than the
// same pixel in a browser - at 50 per cent coverage 187 where a browser gives 128. The browser is what
// the surface has to agree with, and tests/fixtures/browser_compositing_capture.json is that answer
// taken from Chrome's own canvas 2D rather than from any Ruu code: 50,30,10 / 100,60,20 / 151,90,30 /
// 200,120,40 at a=64/128/192/255, for a rect fill and a disc fill alike, and 128 for white at half
// coverage. The surface composites in the encoded values it stores now, so that is what this grades.
//
// tests/alpha_dense/main.ruu prints the pixel produced by each of the 256 coverage values of
// (200,120,40) over #000, #606060 and #FFFFFF - 768 pixels, 2304 channel samples - and this file grades
// them against the encoded model, with the linear-light model required to be far away.
//
// THE TOLERANCE WAS CHOSEN BEFORE THE SERIES WAS RUN, so the probe cannot be graded against itself:
//   - the encoded model may be off by at most 2 levels on any channel: the blend is integer arithmetic
//     with one rounding, and two is room for the ends of the range;
//   - the LINEAR-LIGHT model must be off by at least 20 levels somewhere, or this file could not tell a
//     surface that composites encoded values from one that went back to mixing light.
//
// AND THE TWO IMPLEMENTATIONS OF THIS RULE MUST AGREE. The rule exists twice: gfx::mix_channel in the
// stdlib, reached by plot and by anything that blends a single pixel, and ruu_mix_channel in
// compiler/backend/fbrow/blend_row.h, reached by every translucent span through fb/shim_env.c. There IS
// a comparison already - tests/blend_row_vs_ruu.test.js, which renders a sprite through the Ruu
// reference, the native row blend and img::blit and asserts the three checksums are equal - but its
// sprite carries five alphas (0, 1, 127, 254, 255), so a drift between the two implementations at any
// other coverage value would leave it green. The probe therefore draws every coverage value twice, once
// through fill_rect (the span path, ruu_mix_channel) and once through plot (gfx::blend, gfx::mix_channel),
// on the same background, and this file requires the two pixels to be EQUAL for all 768 pairs.
const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-alpha-dense-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const SRC = [200, 120, 40];
const LIN_TOLERANCE = 2;
const ENCODED_FLOOR = 20;

const lin = (c) => {
  const f = c / 255;
  return f <= 0.04045 ? f / 12.92 : ((f + 0.055) / 1.055) ** 2.4;
};
const enc = (v) => {
  const x = Math.max(0, Math.min(1, v));
  const e = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  return e * 255;
};

function buildAndRun(moduleRoot, name) {
  const shim = join(dir, 'shim_env.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [ruu, 'build', join(root, 'tests/alpha_dense/main.ruu'),
    '--backend=llvm', `--link=${shim}`, '--cap=env', `--module-root=${moduleRoot}`, `--out=${out}`],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
}

// The rule, in one place, so the case that must pass and the case that must fail are graded by the same
// arithmetic: every produced channel against the exact sRGB inverse, and against the encoded model.
function grade(stdout) {
  let worstLight = { e: -1 };
  let worstEncoded = { e: -1 };
  let samples = 0;
  let exact = 0;
  let pathDiff = 0;
  let pathWorst = { d: -1 };
  for (const line of stdout.split('\n')) {
    const m = /^bg=(\d+) a=(\d+) r=(\d+) g=(\d+) b=(\d+) pr=(\d+) pg=(\d+) pb=(\d+)$/.exec(line.trim());
    if (!m) continue;
    const viaPlot = [Number(m[6]), Number(m[7]), Number(m[8])];
    const bg = Number(m[1]);
    const a = Number(m[2]);
    const got = [Number(m[3]), Number(m[4]), Number(m[5])];
    for (let ch = 0; ch < 3; ch += 1) {
      const wantLight = Math.round(enc((lin(SRC[ch]) * a + lin(bg) * (255 - a)) / 255));
      const eLight = Math.abs(got[ch] - wantLight);
      samples += 1;
      if (eLight > worstLight.e) worstLight = { e: eLight, bg, a, ch, got: got[ch], want: wantLight };
      const wantEnc = Math.round((SRC[ch] * a + bg * (255 - a)) / 255);
      const eEnc = Math.abs(got[ch] - wantEnc);
      if (eEnc === 0) exact += 1;
      if (eEnc > worstEncoded.e) worstEncoded = { e: eEnc, bg, a, ch, got: got[ch], want: wantEnc };
      const d = Math.abs(got[ch] - viaPlot[ch]);
      if (d > 0) pathDiff += 1;
      if (d > pathWorst.d) pathWorst = { d, bg, a, ch, span: got[ch], plot: viaPlot[ch] };
    }
  }
  return { worstLight, worstEncoded, samples, exact, pathDiff, pathWorst };
}

function assertEncodedIsRight(g) {
  assert.equal(g.samples, 768 * 3, 'all 256 coverages on three backgrounds were graded: ' + g.samples);
  assert.ok(g.worstEncoded.e <= LIN_TOLERANCE,
    `the encoded model holds to ${LIN_TOLERANCE} levels; worst was ${g.worstEncoded.e} at ${JSON.stringify(g.worstEncoded)}`);
  assert.ok(g.exact >= g.samples * 0.9,
    `at least nine samples in ten land on the exact encoded value; exact was ${g.exact} of ${g.samples}`);
  assert.ok(g.worstLight.e >= ENCODED_FLOOR,
    `the linear-light model must be at least ${ENCODED_FLOOR} levels away or this file cannot separate them; worst was ${g.worstLight.e}`);
}

test('the dense alpha probe has what it needs to run', () => {
  assert.ok(ZIG, 'set RUU_ZIG: without a zig binary the dense alpha probe cannot run, and a check that cannot run must not report as passed');
});

test('every coverage value blends in the encoded values to within 2 levels, and the linear-light model is 20 or more away', () => {
  const g = grade(buildAndRun(join(root, 'engine/gpu'), 'ad'));
  assertEncodedIsRight(g);
  assert.equal(g.pathDiff, 0,
    `the span path (ruu_mix_channel) and the plot path (gfx::mix_channel) must agree on every coverage value; ${g.pathDiff} channel samples differ, worst ${JSON.stringify(g.pathWorst)}`);
});

// THE MUTATION IS PART OF THE TEST, AND IT TARGETS THE CODE THAT ACTUALLY BLENDS THESE PIXELS.
// A translucent rect does not go through gfx::mix_channel: fill_rect hands a span to the host seam,
// fb/shim_env.c calls ruu_gfx_fb_blend_span, and that builds its table with ruu_mix_channel from
// compiler/backend/fbrow/blend_row.h. A first attempt mutated gfx::mix_channel and the probe did not
// move by one level, which is the probe telling which function it measures. So the mutation copies fb/
// and the header into a temp tree with the same relative layout, replaces the header's encoded
// interpolation with the LIGHT one - the model this tree used to hold - compiles that shim, and requires
// the rule above to reject the result.
test('the mutation the rule must catch: interpolating the encoded value instead of the light is rejected', () => {
  const t = join(dir, 'mut');
  for (const sub of ['fb', 'compiler/backend/fbrow']) {
    const cp = spawnSync('mkdir', ['-p', join(t, sub)], { encoding: 'utf8' });
    assert.equal(cp.status, 0, cp.stderr);
  }
  let cp = spawnSync('cp', [join(root, 'fb/shim_env.c'), join(t, 'fb/shim_env.c')], { encoding: 'utf8' });
  assert.equal(cp.status, 0, cp.stderr);
  const hdr = join(t, 'compiler/backend/fbrow/blend_row.h');
  cp = spawnSync('cp', [join(root, 'compiler/backend/fbrow/blend_row.h'), hdr], { encoding: 'utf8' });
  assert.equal(cp.status, 0, cp.stderr);
  const src = readFileSync(hdr, 'utf8');
  const from = '  return ((s & 255u) * a + (d & 255u) * (255u - a) + 127u) / 255u;';
  assert.equal(src.split(from).length - 1, 1, 'ruu_mix_channel is still the body this mutation targets');
  writeFileSync(hdr, src.replace(from, '  unsigned l = ((unsigned)ruu_lin_of[s & 255u] * a + (unsigned)ruu_lin_of[d & 255u] * (255u - a) + 127u) / 255u;\n  return (unsigned)ruu_enc_of[l >> 4];'));

  const shim = join(t, 'shim_mut.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(t, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const out = join(t, 'adm');
  const b = spawnSync(process.execPath, [ruu, 'build', join(root, 'tests/alpha_dense/main.ruu'),
    '--backend=llvm', `--link=${shim}`, '--cap=env', `--module-root=${join(root, 'engine/gpu')}`, `--out=${out}`],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stdout + r.stderr);

  const g = grade(r.stdout);
  assert.equal(g.samples, 768 * 3, 'the mutated shim still reports every sample: ' + g.samples);
  assert.throws(() => assertEncodedIsRight(g), /encoded model holds to|exact encoded value|linear-light model must be at least/,
    'the light blend must be rejected by the same rule that accepts the real tree; worst was ' + JSON.stringify(g.worstEncoded));
});
