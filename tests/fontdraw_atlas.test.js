// fontdraw's two drawing paths have to agree, and the GPU one has to stay honest about what it
// cannot do. examples/android-arabic/atlas_check.ruu draws the same shaped run twice - once through
// fontdraw::draw (the canvas blit, the reference) and once through fontdraw::draw_atlas (one quad
// from an atlas texture) - reads both back from the framebuffer and compares them channel by
// channel. This test runs that program and holds it to "no difference at all".
//
// The check is only worth anything if the two paths actually draw something, so the ink counts it
// prints are asserted too: a comparison of two blank frames would pass and prove nothing.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
import { cases, reportCases } from './helpers/cases.js';

const zig = llvmInternals.findZig();
const shim = hostShim();
const opts = { skip: (!zig && 'Zig unavailable') || (!shim && 'no zig to build fb/shim_env.c') };
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-atlas-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the atlas path draws the same pixels as the canvas path', opts, () => {
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', join(root, 'examples/android-arabic/atlas_check.ruu'), '--backend=llvm', `--link=${shim}`, `--out=${join(dir, 'atlas')}`], {
    env: { ...process.env, RUU_ZIG: zig },
    encoding: 'utf8',
  });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const run = spawnSync(join(dir, 'atlas', 'program'), [], { env: { ...process.env, SHIM_W: '640', SHIM_H: '220' }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const out = run.stdout;
  // both paths drew: the ink counts are pixels that are not the background
  const ink = [...out.matchAll(/ink_canvas=(\d+) ink_atlas=(\d+)/g)];
  assert.equal(ink.length, 3, out);
  for (const m of cases('fontdraw_atlas', ink)) {
    assert.equal(m[1], m[2], `the two paths covered different pixels: ${m[0]}`);
    assert.ok(Number(m[1]) > 200, `nothing was drawn, so the comparison proves nothing: ${m[0]}`);
  }
  assert.match(out, /hit differing=0 max_channel_diff=0/);
  assert.match(out, /miss differing=0 max_channel_diff=0/);
  // a run that does not fit the atlas falls back to the canvas path, is counted, and still matches
  assert.match(out, /reject differing=0 max_channel_diff=0/);
  assert.match(out, /small_atlas rejected=1 packed=0/);
  // a frame of text is one draw call
  assert.match(out, /draw_calls=1/);
  assert.match(out, /atlas_check PASS/);
});
test.after(() => reportCases('fontdraw_atlas', { skipped: true }));
