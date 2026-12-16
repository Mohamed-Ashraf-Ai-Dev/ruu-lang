import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostShim } from './_shim.js';

// A GLYPH WHOSE PEN IS BETWEEN TWO PIXELS MUST LAND BETWEEN THEM.
//
// The shaper gives the drawer a pen position in 1/256 px (compiler/stdruu/font.ruu says so on the
// fixed-point calls), so the contract this asserts is the shaper's own unit reaching the screen: a pen
// moved by d must move the ink by d. Measured on the tree as it stands, it does not - the fill in
// compiler/stdruu/paths.ruu resolves 1/4 px horizontally (SUB=4, SFP=64) and turns a crossing into a
// column through `ev / SUB`, so a phase below a quarter pixel is truncated and the curve is not even
// monotonic: 0.25 px moves the ink 0.007 px and 0.625 px moves it 1.065 px.
//
// The bounds are stated rather than fitted. A phase must land within 0.05 px of its offset - five
// times tighter than the quarter pixel the fill currently resolves, and loose enough for the coverage
// quantisation a correct rasteriser still has - and the total coverage must stay within 1 per cent of
// the integer render, because a translation does not change how much ink a glyph has.
const zig = process.env.RUU_ZIG;
const shim = hostShim();
const dir = mkdtempSync(join(tmpdir(), 'ruu-subpixel-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const TOLERANCE_MPX = 50;   // 0.05 px
const COVERAGE_PCT = 1;     // per cent of the phase-0 coverage

function measure() {
  const out = join(dir, 'build');
  const b = spawnSync('node', ['bin/ruu.js', 'build', 'tests/text_subpixel/main.ruu', '--backend=llvm',
    `--link=${shim}`, '--android-gfx', '--cap=env', '--module-root=compiler/stdruu',
    '--module-root=engine/gpu', '--module-root=tests/helpers', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 60000, env: process.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const rows = [];
  for (const line of r.stdout.trim().split('\n')) {
    if (!line.startsWith('text_subpixel phase=')) continue;
    const f = {};
    for (const kv of line.trim().split(' ').slice(1)) {
      const i = kv.indexOf('=');
      if (i > 0) f[kv.slice(0, i)] = kv.slice(i + 1);
    }
    rows.push(f);
  }
  assert.ok(rows.length >= 9, 'the probe printed a row per phase: ' + r.stdout);
  return rows;
}

test('a glyph drawn between two pixels lands between them, by its own offset', { skip: !zig || !shim ? 'no zig to build the host shim' : false }, () => {
  const rows = measure();
  const base = rows[0];
  assert.notEqual(base.centroid_mpx, '-1', 'phase 0 drew ink, so the comparison has a reference');
  const baseCov = Number(base.cov);
  const baseCen = Number(base.centroid_mpx);
  const bad = [];
  let worst = 0;
  let worstAt = '';
  for (const row of rows) {
    const phase = Number(row.phase);
    const expected = phase * 1000 / 256;          // the offset, in thousandths of a pixel
    const got = Number(row.centroid_mpx) - baseCen;
    if (Math.abs(got - expected) > worst) { worst = Math.abs(got - expected); worstAt = 'phase ' + phase + '/256'; }
    if (Math.abs(got - expected) > TOLERANCE_MPX) {
      bad.push(`phase ${phase}/256 px: the ink moved ${got} mpx, the pen moved ${Math.round(expected)}`);
    }
    const cov = Number(row.cov);
    const pct = Math.abs(cov - baseCov) * 100 / baseCov;
    if (pct > COVERAGE_PCT) {
      bad.push(`phase ${phase}/256 px: coverage ${cov} against ${baseCov} at phase 0, ${pct.toFixed(2)} per cent`);
    }
  }
  assert.deepEqual(bad, [], 'the pen position does not reach the pixels (worst ' + worst + ' mpx at ' + worstAt + ', tolerance ' + TOLERANCE_MPX + '):\n  ' + bad.join('\n  '));
});
