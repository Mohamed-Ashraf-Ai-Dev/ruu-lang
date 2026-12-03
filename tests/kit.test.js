// Host test of compiler/stdruu/kit.ruu flexbox layout: fixed/fill/hug sizing, gaps,
// padding, stretch cross, and text measurement defaults. Pure layout math, no renderer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
test('kit flexbox layout', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kit-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/layout.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program')).stdout);
  // column 400x800 pad 10 gap 5: header fixed 60, body fill, footer fixed 40
  assert.match(out, /h 10,10 48x60/);
  assert.match(out, /b 10,75 32x670/);
  assert.match(out, /f 10,750 32x40/);
  // row 300x100 stretch: fill 1, fixed 50, fill 2 -> 83, 50, 166
  assert.match(out, /a 0 83x100/);
  assert.match(out, /m 83 50x100/);
  assert.match(out, /c 133 166x100/);
  // hug text leaf: 5 chars x 8px default measure, 20px line height
  assert.match(out, /t 40x20/);
  // hit-testing: tagged leaves, outside point, and a deep child inside a padded fill row
  assert.match(out, /hit1=7/);
  assert.match(out, /hit2=9/);
  assert.match(out, /hit3=0/);
  assert.match(out, /hit4=42/);
});

test('kit theme and rtl', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kitrtl-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/theme_rtl.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program')).stdout);
  // dark theme: card colors, accent widget, primary/muted text, light palette values
  assert.match(out, /card bg=1973790 fg=16119285 r=12 blur=6/);
  assert.match(out, /w id=5 bg=6726655 fg=1184274/);
  assert.match(out, /leaf fg=16119285 muted=10265519/);
  assert.match(out, /light bg=16448250 accent=26316/);
  // rtl row mirrors child order: rightmost first (240, 190, 140)
  assert.match(out, /ra x=240/);
  assert.match(out, /rb x=190/);
  assert.match(out, /rc x=140/);
  // rtl column: cross start = right edge (x=70 of 100), cross end = left edge (x=0)
  assert.match(out, /cs x=70/);
  assert.match(out, /ce x=0/);
  // ltr control unchanged
  assert.match(out, /pa x=10/);
  // hit-testing works on mirrored rects
  assert.match(out, /hitr=33/);
});
