import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// ALPHA IS LINEAR IN LIGHT, GRADED ON EVERY COVERAGE VALUE INSTEAD OF ON FOUR OF THEM.
//
// The scene's tile 3 states a=64/128/192/255 over two backgrounds. A blend that is right at those four
// and wrong between them passes it, and between them is where a UI lives. tests/alpha_dense/main.ruu
// prints the pixel produced by each of the 256 coverage values of (200,120,40) over #000, #606060 and
// #FFFFFF - 768 pixels, 2304 channel samples - and this file grades them against the exact sRGB inverse.
//
// THE TOLERANCE WAS CHOSEN BEFORE THE SERIES WAS RUN, so the probe cannot be graded against itself:
//   - the linear-light model may be off by at most 2 levels on any channel. The renderer reaches light
//     through two tables (encoded byte -> 16-bit light, and 12-bit light -> encoded byte), so a correct
//     blend lands within a level of the float answer and two is room for the table ends;
//   - the ENCODED model must be off by at least 20 levels somewhere, or the series could not tell the two
//     models apart and would pass a renderer that interpolated the wrong quantity.
// Measured on this tree: worst 1 level for the light model (2191 of 2304 samples exact, 113 one level
// off), worst 56 levels for the encoded model at a=49 over black on the blue channel.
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
  for (const line of stdout.split('\n')) {
    const m = /^bg=(\d+) a=(\d+) r=(\d+) g=(\d+) b=(\d+)$/.exec(line.trim());
    if (!m) continue;
    const bg = Number(m[1]);
    const a = Number(m[2]);
    const got = [Number(m[3]), Number(m[4]), Number(m[5])];
    for (let ch = 0; ch < 3; ch += 1) {
      const wantLight = Math.round(enc((lin(SRC[ch]) * a + lin(bg) * (255 - a)) / 255));
      const eLight = Math.abs(got[ch] - wantLight);
      samples += 1;
      if (eLight === 0) exact += 1;
      if (eLight > worstLight.e) worstLight = { e: eLight, bg, a, ch, got: got[ch], want: wantLight };
      const wantEnc = Math.round((SRC[ch] * a + bg * (255 - a)) / 255);
      const eEnc = Math.abs(got[ch] - wantEnc);
      if (eEnc > worstEncoded.e) worstEncoded = { e: eEnc, bg, a, ch, got: got[ch], want: wantEnc };
    }
  }
  return { worstLight, worstEncoded, samples, exact };
}

function assertLightIsRight(g) {
  assert.equal(g.samples, 768 * 3, 'all 256 coverages on three backgrounds were graded: ' + g.samples);
  assert.ok(g.worstLight.e <= LIN_TOLERANCE,
    `the linear-light model holds to ${LIN_TOLERANCE} levels; worst was ${g.worstLight.e} at ${JSON.stringify(g.worstLight)}`);
  assert.ok(g.exact >= g.samples * 0.9,
    `at least nine samples in ten land on the exact light value; exact was ${g.exact} of ${g.samples}`);
}

test('the dense alpha probe has what it needs to run', () => {
  assert.ok(ZIG, 'set RUU_ZIG: without a zig binary the dense alpha probe cannot run, and a check that cannot run must not report as passed');
});

test('every coverage value blends in linear light to within 2 levels, and the encoded model is 20 or more away', () => {
  const g = grade(buildAndRun(join(root, 'engine/gpu'), 'ad'));
  assertLightIsRight(g);
  assert.ok(g.worstEncoded.e >= ENCODED_FLOOR,
    `the encoded model must be at least ${ENCODED_FLOOR} levels away or the series cannot separate them; worst was ${g.worstEncoded.e}`);
});

// THE MUTATION IS PART OF THE TEST, AND IT TARGETS THE CODE THAT ACTUALLY BLENDED THESE PIXELS.
// A translucent rect does not go through gfx::mix_channel: fill_rect hands a span to the host seam,
// fb/shim_env.c calls ruu_gfx_fb_blend_span, and that builds its table with ruu_mix_channel from
// compiler/backend/fbrow/blend_row.h. My first attempt mutated gfx::mix_channel and the probe did not
// move by one level, which is the probe telling me which function it measures. So the mutation copies
// fb/ and the header into a temp tree with the same relative layout, replaces the header's light
// interpolation with the encoded one, compiles that shim, and requires the rule above to reject the
// result.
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
  const from = '  unsigned l = ((unsigned)ruu_lin_of[s & 255u] * a + (unsigned)ruu_lin_of[d & 255u] * (255u - a) + 127u) / 255u;\n  return (unsigned)ruu_enc_of[l >> 4];';
  assert.equal(src.split(from).length - 1, 1, 'ruu_mix_channel is still the body this mutation targets');
  writeFileSync(hdr, src.replace(from, '  return (s * a + d * (255u - a) + 127u) / 255u;'));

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
  assert.throws(() => assertLightIsRight(g), /linear-light model holds to|exact light value/,
    'the encoded blend must be rejected by the same rule that accepts the real tree; worst was ' + JSON.stringify(g.worstLight));
});
