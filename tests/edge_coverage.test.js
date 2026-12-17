// Tile 1's numbers: how many distinct blends a curve's edge actually carries, counted on shapes that
// are alone on their canvas.
//
// The tile said "the disc's edge carries 28 distinct blends between its fill and the background and
// the 2px ring's edges carry 67". No region, no rule - and the scene draws four diagonals across both
// shapes, so no annulus count could separate the curve's edge from a line crossing it. This instrument
// draws the disc and the ring on a canvas of their own, and counts in the one-pixel band the
// mathematical edge passes through:
//   disc, r in 45.5..46.5 around (100,100)        25 distinct blends
//   ring, r in 43.5..46.5 around (300,100)        45 distinct blends (both edges of the 2px ring)
// Rule: distinct pixel values in the band other than the shape's own colour. The region is the edge
// and not an annulus because the question a reader asks here is "are curves antialiased at all", and
// an annulus several pixels wide answers a different one - which is how the old number became
// impossible to re-run.
//
// So the sentence's 28 and 67 do not survive a stated region either: the shapes alone carry 25 and 45.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('AA edges: the disc edge carries 25 distinct blends and the ring 45, on shapes alone on their canvas',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-edges-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./edge_cases/edges.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);

  const disc = /disc_edge band 45\.5\.\.46\.5 count=(\d+)/.exec(out);
  const ring = /ring_edges bands 43\.5\.\.46\.5 count=(\d+)/.exec(out);
  assert.ok(disc && ring, out);

  assert.ok(Number(disc[1]) > 2, `the disc's edge carries ${disc[1]} distinct blends - a threshold, not coverage`);
  assert.ok(Number(ring[1]) > 2, `the ring's edges carry ${ring[1]} distinct blends - a threshold, not coverage`);

  assert.equal(Number(disc[1]), 25,
    `the disc's edge band carries ${disc[1]} distinct blends, not 25 - and not the 28 the tile's sentence carried, which was counted over a region it did not state`);
  assert.equal(Number(ring[1]), 45,
    `the ring's edge bands carry ${ring[1]} distinct blends, not 45 - and not the 67 the tile's sentence carried`);
});
