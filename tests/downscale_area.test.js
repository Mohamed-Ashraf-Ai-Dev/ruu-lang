// A FILTERED DOWNSCALE MUST AVERAGE THE SOURCE AREA, NOT SAMPLE IT.
//
// Four taps cannot see a source pixel that falls between them. Measured before this test existed: a
// 2 px black line on white, 64x64, filtered into 8x8, came back 255,255,255,... - the line was not
// dimmed, it was GONE, because the sample window landed on the four white pixels beside it. The area
// average for the destination pixel covering the line is 2/8 black = linear 0.75 = 225 encoded.
//
// A 4 px line is the control: 4/8 = linear 0.5 = 188, and a 2x2 window happens to land on it, so that
// one was already right. A tile that only checked the 4 px case would have passed a renderer that
// deletes thin detail, which is why both rows are asserted.
//
// The third assertion pins what a 1:1 filtered blit is: ALMOST the identity. The linear-light round
// trip is quantised, so a channel can come back one level away (measured: 2 of 64 pixels, max delta 1
// per channel). The module's comment says "the source comes back unchanged", which is 1 level too
// strong, and this test states the measured bound instead of the claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('a filtered downscale averages the source area: a 2 px line survives at 225, not 255',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-down-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./downscale_cases/down.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { encoding: 'utf8', cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);

  const line2 = /line2=([\d,]+)/.exec(out);
  const line4 = /line4=([\d,]+)/.exec(out);
  const idn = /identity_off=(\d+) maxdelta=(\d+)/.exec(out);
  assert.ok(line2 && line4 && idn, out);

  const two = line2[1].split(',').map(Number);
  const four = line4[1].split(',').map(Number);
  // 2 px of 8 is a quarter of the destination pixel: linear 0.75 encodes to 225. 255 is the failure
  // this test exists for - the line removed from the picture.
  assert.equal(two[0], 225, `a 2 px line downscaled 8x is the area average 225, not ${two[0]} (255 = the line vanished)`);
  assert.deepEqual(two.slice(1), [255, 255, 255, 255, 255, 255, 255], 'the white columns stay white');
  assert.equal(four[0], 188, `a 4 px line is the area average 188, not ${four[0]}`);
  assert.deepEqual(four.slice(1), [255, 255, 255, 255, 255, 255, 255], 'the white columns stay white');

  // 1:1 IS EXACT: the sample lands on a pixel centre and the pixel is copied. Before the copy-out
  // shortcut it went through the linear-light tables and came back one level off on 2 of 64 pixels,
  // because lin_of is 16-bit and enc_of indexes >>4.
  assert.equal(Number(idn[2]), 0, `a 1:1 filtered blit is exact, saw max delta ${idn[2]}`);
  assert.equal(Number(idn[1]), 0, `a 1:1 filtered blit copies every pixel, saw ${idn[1]} drifting`);
});
