// A fast path gated on a condition nobody re-examines is the bug class this test exists for.
//
// engine/gpu/gfx.llvm.ruu fills the inside of a rounded rect as plain full-cover rects and runs the
// per-pixel distance field only on the 1px ring and the corner boxes. Until 26 Dec 2026 that path
// was gated on `alpha(color) == 255`, so every translucent rounded rect - and a shadow in this
// language IS a stack of translucent rounded rects, there being no blur primitive - ran the field
// over the whole rectangle with a plot() per pixel. A 972x400 card cost 13-14 ms translucent
// against 0 ms opaque, a six-layer shadow 84 ms, and an app's frame 281 ms. Nothing noticed.
//
// So the guard is a RATIO, not a duration: the two fills cover the same pixels, and the tolerance is
// wide enough that a slow or loaded machine cannot trip it, while the failure it catches was 30x.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const FACTOR = 4;      // measured 30x when the gate was wrong; ~1x when it is right
const SLACK_MS = 6;    // 1 ms clock resolution over 20 reps of a card-sized fill

// Which tree is being measured, so a failure says where it was standing.
const tree = (() => {
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  const head = r.status === 0 ? r.stdout.trim() : '';
  const dirty = spawnSync('git', ['status', '--porcelain'], { encoding: 'utf8' });
  const changed = dirty.status === 0 && dirty.stdout.trim() !== '';
  return `${head || 'no-git'}${changed ? ' (dirty tree)' : ''}`;
})();

test('a translucent rounded rect costs the same per pixel as an opaque one',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-draw-ratio-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./draw_ratio_cases/fills.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, SHIM_W: '1080', SHIM_H: '2400' }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const m = String(r.stdout).match(/opaque_ms=(\d+) translucent_ms=(\d+) px=(\d+)/);
  assert.ok(m, `the probe printed no timings: ${r.stdout}`);
  const opaque = Number(m[1]), translucent = Number(m[2]), px = Number(m[3]);
  assert.ok(px > 300000, `the probe filled only ${px} pixels; a smaller rect proves less`);
  const ceiling = Math.max(opaque * FACTOR, opaque + SLACK_MS);
  assert.ok(translucent <= ceiling,
    `tree ${tree}: 20 fills of ${px} pixels each took ${opaque} ms opaque and ${translucent} ms translucent, `
    + `so one translucent fill is ${(translucent / 20).toFixed(2)} ms against ${(opaque / 20).toFixed(2)} ms `
    + `opaque (allowed: ${ceiling} ms for 20, i.e. ${FACTOR}x or +${SLACK_MS} ms). The interior of a translucent `
    + 'shape is full cover exactly like an opaque one, so the opaque interior has a fast path the translucent '
    + 'one is not taking - look at fill_round_rect in engine/gpu/gfx.llvm.ruu. A shadow is a stack of these, '
    + 'so every app pays it. Reproduce with: bash bench/draw/run.sh');
});
