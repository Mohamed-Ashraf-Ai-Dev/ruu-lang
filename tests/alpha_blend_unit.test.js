// Alpha is linear in LIGHT, and the reference scene's own sentence says it in the wrong space.
//
// examples/gfxq/scene8.ruu tile 3 said the four bars over #000 and the four over #606060 "have to
// land on 200*a/255 and 96+(200-96)*a/255". Those are ENCODED-sRGB interpolations, and the tile's
// own headline is that alpha is linear in light and not in encoded sRGB - so the sentence contradicted
// the tile. Measured on the render (scene8.ppm at this tree, bars sampled at their centres):
//   a= 64 over #000     measured (106, 61, 16)  encoded model (50, 30, 10)   linear model (106, 61, 16)
//   a=128 over #000     measured (147, 87, 26)  encoded model (100, 60, 20)  linear model (147, 87, 27)
//   a=192 over #000     measured (176,105, 34)  encoded model (151, 90, 30)  linear model (176,105, 34)
//   a= 64 over #606060  measured (132,103, 86)  encoded model (122,102, 82)  linear model (132,103, 86)
// The linear model agrees to 1/255; the encoded model is off by up to 56/255. So the renderer is
// right, the sentence was wrong, and this is the gate on both: the linear model must hold, and the
// encoded model must be FAR ENOUGH away that a renderer that moved to sRGB blending would fail.
//
// The unit is the point again. A raw channel sum, or an interpolation of encoded bytes, is not a
// measure of light; the framebuffer stores encoded sRGB and gfx::plot blends in linear light.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const FG = [200, 120, 40];
const ALPHAS = [64, 128, 192, 255];
const BGS = { black: [0, 0, 0], grey: [96, 96, 96] };
const LINEAR_TOL = 2;
const SEPARATION = 8;

const lin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const enc = (c) => { c = Math.max(0, Math.min(1, c)); return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055); };

test('alpha: the bars land on the linear-light interpolation, and not on the encoded one',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-alpha-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./alpha_cases/bars.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));

  const bars = [...String(r.stdout).matchAll(/bar a=(\d+) black=(\d+) grey=(\d+)/g)]
    .map((m) => ({ a: Number(m[1]), black: Number(m[2]), grey: Number(m[3]) }));
  assert.equal(bars.length, 4, String(r.stdout));

  const chan = (v) => [(v >> 24) & 255, (v >> 16) & 255, (v >> 8) & 255];
  const seen = [];
  for (const bar of bars) {
    assert.ok(ALPHAS.includes(bar.a), `unexpected alpha ${bar.a}`);
    for (const [name, bg] of Object.entries(BGS)) {
      const got = chan(bar[name]);
      const model = FG.map((f, i) => enc(lin(f) * (bar.a / 255) + lin(bg[i]) * (1 - bar.a / 255)));
      const encModel = FG.map((f, i) => f * (bar.a / 255) + bg[i] * (1 - bar.a / 255));
      const dLin = Math.max(...got.map((g, i) => Math.abs(g - model[i])));
      const dEnc = Math.max(...got.map((g, i) => Math.abs(g - encModel[i])));
      assert.ok(dLin <= LINEAR_TOL,
        `a=${bar.a} over ${name}: measured ${got.join(',')} is ${dLin.toFixed(1)}/255 from the linear-light model ${model.map((x) => x.toFixed(1)).join(',')}, over the ${LINEAR_TOL}/255 tolerance`);
      seen.push({ a: bar.a, name, dEnc: Math.round(dEnc) });
    }
  }
  const separated = seen.filter((s) => s.dEnc > SEPARATION);
  assert.ok(separated.length >= 4,
    `the encoded model is within ${SEPARATION}/255 at ${seen.length - separated.length} of 8 samples, so this test cannot tell a light blend from an sRGB one: ${JSON.stringify(seen)}`);
});
