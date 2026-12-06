// A drop shadow is generated from the box's own silhouette, not by blurring the live
// framebuffer. The regression: a shape drawn before a shadowed box had its colour smeared
// up into the shadow band, and the smear stopped at the blur region's edge, so it looked
// like a rendering artifact at the top of every shape under a card.
//
// The fixture prints the column above a bright shape's topmost point before and after a
// shadowed box whose shadow reaches down to that point. Above the shape's own antialiased
// edge the two columns must be identical, and on the background the shadow must have done
// something - otherwise this test would pass by drawing nothing.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const ready = ZIG && SHIM && existsSync(SHIM);

test('a shadow does not change the pixels of a shape drawn before it', { skip: !ready && 'set RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-shadow-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/shadow_silhouette/main.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d } }).stdout);
  const line = (tag) => {
    const l = out.split('\n').find((x) => x.startsWith(tag + ' '));
    assert.ok(l, `no ${tag} line in: ${out}`);
    return l.slice(tag.length + 1).split(' ').map(Number);
  };
  const shape = line('shape');
  const shadowed = line('shadowed');
  assert.equal(shape.length, shadowed.length);
  for (let i = 4; i < shape.length; i++) {
    assert.equal(shadowed[i], shape[i], `row ${28 + i}: the shadow changed a pixel of the shape above it (${shape[i]} -> ${shadowed[i]})`);
  }
  assert.ok(shadowed.slice(0, 4).some((v, i) => v !== shape[i]), 'the shadow changed nothing at all - it was not drawn');
});
