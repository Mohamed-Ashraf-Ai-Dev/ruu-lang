// Tiles 5 and 6 THROUGH THE ENGINE, and the numbers moved when they started calling it.
//
// Until the transform path landed, tile 5 carried its own sampling loop through gfx::px_set, so what
// it proved was the test's arithmetic plus px_set's coverage - not a renderer. The scene now calls
// blit_scaled and blit_scaled_filtered, and this test asserts what those operations produce:
//   nearest  (blit_scaled)           2 values, 0 and 255, nothing intermediate
//   filtered (blit_scaled_filtered)  8 values - 0, 94, 130, 156, 178, 197, 213, 255 - 220 of 1296
//                                    pixels intermediate
//   at 4x    (blit_scaled)           2 values, the white row in rows 32-35 and the white column in
//                                    columns 80-83 of the 160x80 destination: 4px bands, nothing
//                                    doubled, nothing half-covered
//
// AND THE MOVEMENT IS THE FINDING. The old loop interpolated ENCODED channels and gave 0, 28, 57, 85,
// 113, 142, 170, 255 with 212 intermediate pixels. The engine interpolates in LINEAR LIGHT, like every
// other blend in gfx, and gives 0, 94, 130, 156, 178, 197, 213, 255 with 220. Both have eight levels
// and the same 1px diagonal; the difference is the space, and the engine's is the one the module's own
// blend comment argues for - blending encoded values puts a half-covered white pixel 52 levels dark.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const FILTERED = [0, 94, 130, 156, 178, 197, 213, 255];

test('scale through the engine: nearest two-valued, filtered eight levels in light, 4x a 4px band',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-scale3x-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./scale_cases/scale3x.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);

  const near = /nearest count=(\d+) mid=(\d+) values=([\d,]+)/.exec(out);
  const filt = /filtered count=(\d+) mid=(\d+) values=([\d,]+)/.exec(out);
  const x4 = /x4 rows=([\d,]*) cols=([\d,]*) distinct=(\d+)/.exec(out);
  assert.ok(near && filt && x4, out);

  assert.equal(Number(near[1]), 2, `blit_scaled produced ${near[1]} distinct values, not 2: ${out}`);
  assert.equal(Number(near[2]), 0, `blit_scaled produced ${near[2]} intermediate pixels; nearest repeats, it does not blend`);
  assert.deepEqual(near[3].split(',').filter(Boolean).map(Number).sort((a, c) => a - c), [0, 255]);

  assert.equal(Number(filt[1]), FILTERED.length,
    `blit_scaled_filtered produced ${filt[1]} distinct values, not ${FILTERED.length}: ${filt[3]}`);
  assert.deepEqual(filt[3].split(',').filter(Boolean).map(Number).sort((a, c) => a - c), FILTERED,
    `filtered values ${filt[3]} are not the eight levels the linear-light blend gives (an encoded-space blend would give 0, 28, 57, 85, 113, 142, 170, 255)`);
  assert.equal(Number(filt[2]), 220, `the filtered block has ${filt[2]} intermediate pixels, not 220`);

  assert.equal(x4[1], '32,33,34,35,', `the white row is at rows ${x4[1]}, not four rows 32-35`);
  assert.equal(x4[2], '80,81,82,83,', `the white column is at columns ${x4[2]}, not four columns 80-83`);
  assert.equal(Number(x4[3]), 2, `the 4x block holds ${x4[3]} distinct values, not 2 - nearest must not blend`);
});

// A 1:1 filtered blit is not a copy, and the module comment said it was until this measured it. Two
// claims, both from the same call: an opaque source comes back within one level (the linear-light
// round trip's rounding), and a translucent source is blended with whatever was underneath.
const IDENT = `import gfx;
fn main() {
  var c = gfx::new_canvas(64, 4);
  var i: int32 = 0;
  while i < 32 {
    gfx::px_set(&mut c, i, 0, gfx::rgb((i * 8) as uint32, (255 - i * 8) as uint32, (i * 3) as uint32));
    gfx::px_set(&mut c, i, 1, gfx::rgba((i * 7) as uint32, 128, 64, 255));
    gfx::px_set(&mut c, i, 2, gfx::rgba((i * 7) as uint32, 128, 64, (i * 5 + 60) as uint32));
    i += 1;
  }
  gfx::blit_scaled_filtered(&mut c, 0, 0, 32, 3, 32, 0, 32, 3);
  var y: int32 = 0;
  while y < 3 {
    var maxd: int64 = 0;
    var changed: int64 = 0;
    var k: int32 = 0;
    while k < 32 {
      let a = gfx::px_get(&c, k, y);
      let b = gfx::px_get(&c, k + 32, y);
      let dr = (gfx::red(a) as int64) - (gfx::red(b) as int64);
      let dg = (gfx::green(a) as int64) - (gfx::green(b) as int64);
      let db = (gfx::blue(a) as int64) - (gfx::blue(b) as int64);
      let da = (gfx::alpha(a) as int64) - (gfx::alpha(b) as int64);
      var m = dr; if m < 0 { m = 0 - m; }
      var m2 = dg; if m2 < 0 { m2 = 0 - m2; } if m2 > m { m = m2; }
      var m3 = db; if m3 < 0 { m3 = 0 - m3; } if m3 > m { m = m3; }
      var m4 = da; if m4 < 0 { m4 = 0 - m4; } if m4 > m { m = m4; }
      if m > 0 { changed += 1; }
      if m > maxd { maxd = m; }
      k += 1;
    }
    print("row " + to_string(y) + " changed " + to_string(changed) + " max " + to_string(maxd));
    y += 1;
  }
}
`;

test('a 1:1 filtered blit is a blend, not a copy: opaque within one level, translucent changes',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-ident-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const src = join(d, 'ident.ruu');
  writeFileSync(src, IDENT);
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const rows = String(r.stdout).trim().split('\n');
  const opaque1 = /^row 0 changed (\d+) max (\d+)$/.exec(rows[0]);
  const opaque2 = /^row 1 changed (\d+) max (\d+)$/.exec(rows[1]);
  const alpha = /^row 2 changed (\d+) max (\d+)$/.exec(rows[2]);
  assert.ok(opaque1 && opaque2 && alpha, String(r.stdout));
  for (const [label, m] of [['rgb gradient', opaque1], ['opaque rgba', opaque2]]) {
    assert.ok(Number(m[2]) <= 1, `${label}: a 1:1 opaque blit moved a channel by ${m[2]}, not at most 1`);
  }
  assert.ok(Number(alpha[1]) > 20, `the translucent row changed only ${alpha[1]} of 32 pixels - a 1:1 blit of an alpha ramp is a blend and must move most of them`);
  assert.ok(Number(alpha[2]) > 20, `the translucent row's largest channel move was ${alpha[2]}; a blend over the fill must be far more than rounding`);
});
