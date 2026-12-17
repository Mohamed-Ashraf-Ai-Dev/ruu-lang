// THE UNITS BOUNDARY: a pixel number cannot reach a fixed-point parameter.
//
// WHY THIS TEST EXISTS. shape::measure_ltr returned 1/256 px and shapedraw::draw_ltr took 1/256 px
// as bare int64s, while every other coordinate in this language is a pixel. The two were
// interchangeable to the compiler, so the wrong one was accepted silently and the renderer divided
// it by 256 at the far end. Measured on main 406dd63d, "Hello" at 40 px on a 400x120 canvas:
//
//   draw_ltr_px(40, 60)                     ink 815, bbox 41,33..123,60, checksum 4180305962
//   draw_ltr(40, 60)  pixels into fixed pt   ink  49, bbox  1,0..76,0   - one row at the top edge
//   draw_ltr_px(measure_ltr(...), 60)       ink   0                      - nothing at all
//
// A wrong call that draws nothing looks like "nothing was drawn", not like a units mistake, and
// costs a render cycle to diagnose. So the unit is a type: shape::Fp. A raw number at one of these
// parameters is now E0200 at the call site.
//
// THIS IS A PROOF, NOT A NET. The second half builds a file whose only content is the two wrong
// calls above and requires the build to FAIL naming shape::Fp. Before the type, that file built and
// ran; if it ever builds again, this test goes red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const SKIP = (!ZIG || !SHIM || !existsSync(SHIM)) ? 'needs RUU_ZIG and the host shim' : false;

// Recorded on main 406dd63d, before the type existed, by the same probe with the wrong calls beside
// the right ones. The right call's picture must not move when the unit becomes a type.
const INK = 815;
const BBOX = '41,33..123,60';
const CHECKSUM = 4180305962;

function build(dir, src, out) {
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const stdruu = new URL('../compiler/stdruu', import.meta.url).pathname;
  const fonts = new URL('./fonts', import.meta.url).pathname;
  return spawnSync('node', [ruu, 'build', src, '-o', out, '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`, `--module-root=${stdruu}`, `--module-root=${fonts}`, '--cap=env'],
  { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8' });
}

test('units: the right call draws the same picture it drew before the unit became a type', { skip: SKIP }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-units-'));
  const src = new URL('./units_boundary/main.ruu', import.meta.url).pathname;
  const b = build(d, src, join(d, 'p'));
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { cwd: d, encoding: 'utf8' });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);

  assert.match(out, /measure_ltr_fp=21730 px=84 px_call=84/, out);
  const row = (tag) => (out.match(new RegExp(`${tag} ink=(\\d+) bbox=(\\S+) checksum=(\\d+)`)) ?? []);
  const a = row('A_px_into_px_call');
  const drow = row('D_fp_into_fp_call');
  assert.equal(Number(a[1]), INK, `A: the pixel call drew ${a[1]} ink pixels, not ${INK}: ${out}`);
  assert.equal(a[2], BBOX, `A: bbox ${a[2]}, not ${BBOX}: ${out}`);
  assert.equal(Number(a[3]), CHECKSUM, `A: checksum ${a[3]}, not ${CHECKSUM}: ${out}`);
  // The same place by the other route, and the same pixels.
  assert.deepEqual([Number(drow[1]), drow[2], Number(drow[3])], [Number(a[1]), a[2], Number(a[3])],
    `D: the fixed-point call drew a different picture than the pixel call: ${out}`);
  // A run placed from a measured width: the second run starts where the first one ended, so the
  // picture is wider by the advance. It is NOT twice the ink: the advance is 21730/256 = 84.88 px,
  // so the two runs abut on a fractional column and five pixels at the seam carry both. Recorded
  // here rather than asserted as a ratio, because the ratio is the thing that would be wrong.
  const e = row('E_run_placed_by_measured_width');
  assert.equal(e[2], '41,33..208,60', `E: the advance did not place the second run: ${out}`);
  assert.equal(Number(e[1]), 1635, `E: ink ${e[1]}, not the recorded 1635: ${out}`);
  assert.equal(Number(e[3]), 3134718677, `E: checksum ${e[3]}, not the recorded 3134718677: ${out}`);
});

test('units: a pixel number at a fixed-point parameter is refused at the call site', { skip: SKIP }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-units-bad-'));
  const src = new URL('./units_boundary/wrong_unit.ruu', import.meta.url).pathname;
  const b = build(d, src, join(d, 'p'));
  const said = String(b.stdout) + String(b.stderr);
  assert.notEqual(b.status, 0, 'the wrong-unit file compiled, so the boundary is open again: ' + said);
  assert.match(said, /E0200/, 'the refusal must be the checker\'s type error: ' + said);
  assert.match(said, /expected shape::Fp, found/, 'the refusal must name the unit it wanted: ' + said);
  // Both directions: pixels into the fixed-point call, and a fixed-point width into the pixel call.
  assert.match(said, /expected int64, found shape::Fp/, 'the other direction must be refused too: ' + said);
  assert.equal(existsSync(join(d, 'p', 'program')), false, 'a refused build must not leave a program');
});
