// Coverage is linear in the ENCODED values the surface stores, and the browser is the reference.
//
// examples/gfxq/scene8.ruu tile 3 said the four bars over #000 and the four over #606060 "have to
// land on 200*a/255 and 96+(200-96)*a/255". Those are the encoded interpolations, and until 25 Dec the
// renderer did the opposite and this file graded the opposite: the bars came out at the linear-light
// values (106,61,16) at a=64 over black where the encoded model says (50,30,10), and the tile's
// sentence was called the wrong half.
//
// THE BROWSER SETTLED IT, and the sentence was right all along. Chrome's own canvas 2D composites
// rgba(200,120,40,a) over black to 50,30,10 / 100,60,20 / 151,90,30 / 200,120,40 at a=64/128/192/255,
// for a rect fill and a disc fill alike, and white at half coverage to 128 (the capture is
// tests/fixtures/browser_compositing_capture.json). Ruu's encoded lerp reproduces every one to the
// digit. So the encoded model must hold, and the linear-light model must be FAR ENOUGH away that a
// renderer that went back to mixing light would fail.
//
// The unit is still the point. A raw channel sum is not a coverage measure; the framebuffer stores
// encoded bytes and coverage is linear in them.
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

test('alpha: the bars land on the encoded interpolation, and not on the linear-light one',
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
      const linModel = FG.map((f, i) => enc(lin(f) * (bar.a / 255) + lin(bg[i]) * (1 - bar.a / 255)));
      const encModel = FG.map((f, i) => f * (bar.a / 255) + bg[i] * (1 - bar.a / 255));
      const dLin = Math.max(...got.map((g, i) => Math.abs(g - linModel[i])));
      const dEnc = Math.max(...got.map((g, i) => Math.abs(g - encModel[i])));
      assert.ok(dEnc <= LINEAR_TOL,
        `a=${bar.a} over ${name}: measured ${got.join(',')} is ${dEnc.toFixed(1)}/255 from the encoded model ${encModel.map((x) => x.toFixed(1)).join(',')}, over the ${LINEAR_TOL}/255 tolerance`);
      seen.push({ a: bar.a, name, dLin: Math.round(dLin) });
    }
  }
  const separated = seen.filter((s) => s.dLin > SEPARATION);
  assert.ok(separated.length >= 4,
    `the linear-light model is within ${SEPARATION}/255 at ${seen.length - separated.length} of 8 samples, so this test cannot tell an encoded blend from a light one: ${JSON.stringify(seen)}`);
});
