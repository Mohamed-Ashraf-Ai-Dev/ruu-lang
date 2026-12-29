// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The label that collapses to its last glyph, as a number and then as a picture.
//
// The cause is known: shape::lig2_cp/lig3_cp answered 0 for "not a ligature", that 0 was handed to
// ttf::glyph_id as U+0000, and any face that maps U+0000 answered with a glyph - so two or three
// characters were swallowed per match and a label reading PHYSLAB drew "B". lig_gid in the fix
// answers the zero codepoint itself, and the faces that showed it are the ones this tree does not
// embed (Carlito, Droid Sans Fallback, the Noto family), which is why no suite saw it.
//
// This is the instrument behind the fix, and it answers two questions the fix's own assertions
// cannot:
//   1. WHICH HALF moved, when a label collapses again. The probe prints the pen x and the advance
//      after every glyph, for a short Latin and a short Arabic string, on both ways this tree builds
//      a face (the whole file parsed, and the five-table rebuild the phone uses). Advances all zero
//      means the advance is COMPUTED wrong; advances right with one pen position means it is
//      APPLIED wrong. Those are different fixes.
//   2. WHAT IT LOOKS LIKE. The same two strings are drawn and dumped as a PPM, so a person judges the
//      render on pixels rather than on a layout table - the device frame in #180's done condition is
//      this picture, taken with the phone's face.
//
// The assertions say what they prove and nothing more: one distinct pen position per glyph, a
// non-zero advance per glyph, and that the draw reaches the surface. The ink count is printed, not
// asserted, because a threshold written from one font at one size is a number about the fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { hostShim } from './_shim.js';

const zig = process.env.RUU_ZIG;
const shim = hostShim();
const dir = mkdtempSync(join(tmpdir(), 'ruu-fontcollapse-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const FONT = 'examples/kit-demo-ar/amiri_subset.ttf';
const skip = !zig || !shim || !existsSync(shim) ? 'no zig to build the probe and the host shim' : false;

function run() {
  const out = join(dir, 'build');
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', 'tests/fontcollapse/probe.ruu', '--backend=llvm', '--cap=env', `--link=${shim}`, '--android-gfx', '--module-root=engine/gpu', '--module-root=compiler/stdruu', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const ppm = join(dir, 'ink.ppm');
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8', timeout: 60000,
    env: { ...process.env, FONTCOLLAPSE_FONT: join(process.cwd(), FONT), SHIM_W: '400', SHIM_H: '160', FB_DUMP: '1', SHIM_FB_DUMP_PATH: ppm },
  });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  return { out: String(r.stdout), ppm };
}

test('every glyph of a Latin and an Arabic string gets its own pen position, on both face paths', { skip }, () => {
  const { out } = run();
  // The summary line is the assertion: one distinct x per glyph means the pen moved for each of them.
  for (const tag of ['latin', 'arabic', 'latin_metrics', 'arabic_metrics']) {
    const m = new RegExp(`^summary ${tag} glyphs=(\\d+) distinct_x=(\\d+)$`, 'm').exec(out);
    assert.ok(m, `the probe printed a summary for ${tag}: ${out}`);
    assert.ok(Number(m[1]) >= 4, `${tag}: the string has its glyphs`);
    assert.equal(Number(m[2]), Number(m[1]),
      `${tag}: ${m[1]} glyphs landed on ${m[2]} distinct pen positions - a collapsed pen is one position for all of them`);
  }
  // And the advance is a real number for each glyph, not zero: zero advances with distinct positions
  // would mean the pen moved by something other than the advance.
  const advances = [...out.matchAll(/^glyph (\w+) n=\d+ gid=\d+ x=-?\d+ adv=(\d+)$/gm)].map((m) => Number(m[2]));
  assert.ok(advances.length >= 16, `the probe printed per-glyph advances: ${out}`);
  assert.ok(advances.every((a) => a > 0), `no glyph has a zero advance: ${advances.join(',')}`);
});

test('the draw reaches the surface at all, and the picture is dumped for a person', { skip }, () => {
  const { ppm } = run();
  const buf = readFileSync(ppm);
  const header = buf.subarray(0, 32).toString('latin1');
  const m = /^P6\n(\d+) (\d+)\n255\n/.exec(header);
  assert.ok(m, `PPM header: ${JSON.stringify(header)}`);
  const w = Number(m[1]), h = Number(m[2]);
  const px = buf.subarray(m[0].length);
  let lit = 0;
  const columns = new Set();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 3;
    if (px[o] + px[o + 1] + px[o + 2] > 0) { lit++; columns.add(x); }
  }
  // WHAT THIS PROVES AND WHAT IT DOES NOT. It proves the shaped draw reached the surface and that the
  // dump is the picture, which is what a person needs to judge the fix. It does NOT assert the ink
  // covers many columns: on this face and this size the dump carries 41 lit pixels across 41
  // columns of 400x160 - about one lit pixel per column, where a filled glyph at 32 px should light
  // hundreds - and a threshold written from that would be a number about this font at this size
  // rather than about the defect. The advance assertions above are the ones that hold the claim.
  // The thin ink is its own finding and not this defect: the advance is right and the coverage is
  // not, which points at the subset's outlines in this fixture or at the fill path.
  assert.ok(lit > 0, 'the shaped text reached the surface');
  console.log(`# fontcollapse ink: ${lit} lit pixel(s) across ${columns.size} column(s) of ${w}x${h}`);
});
