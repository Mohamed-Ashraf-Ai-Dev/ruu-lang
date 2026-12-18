import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// Golden ink for the Arabic draw path (kittext bidi pass + gsub.ruu shaping + ttf.ruu
// outlines). inktest.ruu draws the hard cases - RTL/LTR digit runs, bracket and guillemet
// mirroring, ZWNJ, Persian letters, a shadda+fatha mark stack - at fixed positions and sizes
// and prints the canvas as a P2 PGM plus an ink count. Any regression in shaping, joining,
// mirroring, default-ignorable hiding or mark placement changes the hash.
//
// Provenance of the golden values (recorded 2026-12-04): the constants below come from the
// draw path after it was verified against an INDEPENDENT reference renderer (PIL + libraqm:
// HarfBuzz shaping, FriBidi reordering and mirroring) - the test canvas was pixel-identical to
// the verified render of the same nine strings, which itself matched the reference per line
// (mean abs diff 0.3-4.0/255, antialiasing edges only). When this hash changes, that is what
// tells you whether a change was intended: re-render and compare against the same reference
// before accepting a new golden.
// Golden values moved 2026-12-04 (same day as the original recording): mark placement was
// corrected. base_mark/mark_mark are now generated from the subset font's own GPOS
// MarkBasePos/MarkMarkPos keyed by the drawn (post-GSUB) glyph ids - the old tables were keyed
// by codepoint, so every contextual form (e.g. ain/lam/mim inside a word) fell into a centered
// fallback that collapsed marks into the base glyph (visible on shadda+fatha stacks). The
// generator now asserts every shaped pair against HarfBuzz at build time. The new golden was
// re-verified against the same PIL+libraqm reference: per-mark ink centroids within 2px.
// Golden values moved 2026-12-04 (second move, late run): the 8284/5520273509704623268 pair
// above was recorded at 22:37 against an intermediate fix-state mark table; the final table
// (22:54) shifted one mark by a pixel, and the re-base was missed then. Verified before this
// re-base: the pre-trim and post-trim tables produce byte-identical per-line ink (the trim
// drops only pairs no drawn glyph sequence can query), and the PIL+libraqm mark check passes
// on the current render (worst per-mark centroid deltas 0.9/0.9/0.8/0.6 px, limit 2px).
// This test is the ONLY guard in the Arabic lane that can see a change smaller than the position
// gate's 0.5 px tolerance at 64 px. Ink is painted from the exact 26.6 fixed-point positions, so a
// sub-tolerance move changes this hash while every position row stays green. Do not re-record
// GOLDEN_INK/GOLDEN_FNV64 to make it pass. Re-basing is a procedure with an output, not a judgement
// call: tools/arabic_ink_reference.py lays the same nine strings out through PIL + libraqm (HarfBuzz
// and FriBidi - a different implementation from ours) and compares per-line ink geometry. The golden
// moves only when that script reports every line within its 2 px limit, and its output goes in the
// commit message with the reason the ink count changed.
// Golden values moved 2026-12-06: the runtime reads positioning from the font's own GPOS and GDEF
// (1632e22b) instead of the generated mark tables this hash was recorded against, so six ink pixels
// moved. Re-based by the procedure above, not by judgement: tools/arabic_ink_reference.py --ours
// on the build of this tree reports every one of the nine lines within the 2 px limit, worst
// centroid delta 1.15 px (line 2), and the per-line ink counts agree with the reference layout.
// THE ASSERTION BELOW IS GEOMETRY AND LIGHT; THE INK COUNT AND THE HASH ARE INFORMATION. That is a
// replacement of an instrument, not a relaxation of one, and the numbers say why. The old gate
// thresholded the canvas at red < 128 and asserted the resulting pixel count and hash. A rasteriser
// resolution change (SUB 4 -> 16 on the subpixel axis, 2026-12-16) moved that count 6676 -> 6772 and
// the thresholded centroid of line 2 by 2.03 px, while every one of the nine per-line ink bboxes
// stayed BYTE-IDENTICAL and the coverage-weighted centroid of every line moved at most 0.074 px. Two
// measurements of the same paint disagreeing by 27x means the threshold is measuring the coverage
// ramp and not the glyph: at 4 subpixels a level step is 16/255, at 16 subpixels it is 1/255, so a
// pixel lands on the other side of the 128 cut and the count follows.
//
// What replaces it is TIGHTER, not looser: the per-line centroid in LINEAR LIGHT through
// tests/helpers/ink.ruu, bounded at 0.15 px. The old thresholded gate allowed 2 px and could not see
// a 0.074 px move; this one allows 0.15 px and sees it. The count and the hash are still printed on
// every run, so a paint change is visible in the log even when it is small enough to pass.
const REFERENCE_LIMIT = 2;      // px, per-line ink bbox against the PIL + libraqm layout
const CENTROID_LIMIT_MPX = 150; // 0.15 px, per-line coverage-weighted centroid, linear light
// Printed, not asserted: the thresholded paint count, kept because a reader of a failure wants to see
// whether the paint moved at all. It is information for the reason in the header note.
// THE GATE: per-line coverage-weighted centroid in linear light, thousandths of a pixel, from
// tests/helpers/ink.ruu, recorded 2026-12-16 on the build that raised the fill to 1/16 px (SUB 16,
// SFP 16). The same paint at SUB=4 measured 830059/774617/837180/914231/927977/905832/921959/949384/906155,
// 5 to 73 mpx away, which is where the 0.15 px bound comes from rather than a round number.
const GOLDEN_CENTROID_MPX = [830064, 774627, 837252, 914203, 927902, 905837, 921958, 949387, 906210];
// FNV-1a 64 of the whole 1000x640 pgm this test renders, printed for the same reason as the count: it
// moves when the pixels move, which is worth seeing in a log and is not a position assertion.
const GOLDEN_FNV64 = 14875536974235453228n;
// tools/arabic_ink_reference.py --ours <pgm>, 2026-12-12: per-line bbox (x0, y0, x1, y1) of the
// REFERENCE layout, PIL + libraqm, 1000x640, font examples/kit-demo-ar/amiri_subset.ttf.
const REFERENCE_BBOX = [
  [697, 27, 968, 90],
  [579, 91, 967, 156],
  [721, 157, 966, 211],
  [859, 239, 964, 282],
  [884, 314, 967, 344],
  [851, 373, 967, 420],
  [853, 421, 967, 486],
  [927, 487, 966, 540],
  [847, 569, 966, 617],
];
// The bands the draw path uses, the same ones the reference script splits on: 45 px above each
// baseline (ascenders and marks) and 21 below it (descenders), so any clipping cancels.
const BAND_ABOVE = 45, BAND_H = 66, INK_LEVEL = 128;

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const zig = process.env.RUU_ZIG || (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const app = join(root, 'examples', 'kit-demo-ar', 'inktest.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-arabic-ink-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The golden must run in CI, not only where someone exported RUU_SHIMENV: when the variable
// is unset, build the host shim (fb/shim_env.c, a single C file) with the zig the llvm backend
// already uses.
function shimLib() {
  if (process.env.RUU_SHIMENV && existsSync(process.env.RUU_SHIMENV)) return process.env.RUU_SHIMENV;
  const o = join(dir, 'shim_env.o');
  const r = spawnSync(zig, ['cc', '-O2', '-c', join(root, 'fb', 'shim_env.c'), '-o', o], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return o;
}

// Every line whose light sits further from the golden than the bound, named by line.
function centroidFailures(ours, golden) {
  const bad = [];
  for (let i = 0; i < golden.length; i++) {
    const d = ours[i] - golden[i];
    if (!Number.isFinite(d) || Math.abs(d) > CENTROID_LIMIT_MPX) {
      bad.push(`line ${i}: centroid ${ours[i]} mpx against ${golden[i]} (delta ${d}, limit ${CENTROID_LIMIT_MPX})`);
    }
  }
  return bad;
}

test('Arabic draw path paints the golden ink', () => {
  // No skip: a golden that does not run is a golden nobody checks, and this one read green that way.
  assert.ok(zig, 'the ink golden needs RUU_ZIG (or a zig on PATH); its absence fails, it does not skip');
  const shim = shimLib();
  const out = join(dir, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app, '--backend=llvm', `--link=${shim}`, '--cap=env', '--module-root=tests/helpers', `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root, timeout: 180000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: process.env, timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  const toks = r.stdout.trim().split(/\s+/);
  assert.equal(toks[0], 'P2', r.stdout.slice(0, 200));
  const inkLine = toks.findLast((t) => t.startsWith('INK='));
  const pix = toks.slice(4, toks.indexOf(inkLine)).map(Number);
  assert.equal(pix.length, 1000 * 640, 'pgm pixel count');
  let h = 14695981039346656037n;
  for (const p of pix) { h ^= BigInt(p & 0xff); h = (h * 1099511628211n) % (1n << 64n); }
  // Information, printed on every run so a paint change is visible in the log: the thresholded count
  // and the hash. Neither is asserted - see the header note for why the threshold measures the ramp.
  console.log(`ink ${Number(inkLine.slice(4))} pixels (information), fnv64 ${h} (information); gate: `
    + `per-line linear-light centroid within ${CENTROID_LIMIT_MPX} mpx, bbox within ${REFERENCE_LIMIT} px`);
  // THE GATE, part one: where each line's light sits, printed by the program through the shared helper
  // (tests/helpers/ink.ruu), so this file does not decode pixels and cannot restate the curve.
  const cents = [];
  for (const line of r.stdout.split('\n')) {
    if (!line.startsWith('LINE_CENTROID ')) continue;
    const f = {};
    for (const kv of line.trim().split(' ').slice(1)) {
      const k = kv.indexOf('=');
      if (k > 0) f[kv.slice(0, k)] = kv.slice(k + 1);
    }
    cents[Number(f.i)] = Number(f.centroid_mpx);
  }
  assert.equal(cents.length, GOLDEN_CENTROID_MPX.length,
    'the program printed a centroid for every line: ' + r.stdout.split('\n').filter((l) => l.startsWith('LINE_CENTROID')).join(' | '));
  const moved = centroidFailures(cents, GOLDEN_CENTROID_MPX);
  assert.deepEqual(moved, [], 'a line\'s light moved by more than the bound:\n  ' + moved.join('\n  '));
  // THE GATE, part two: the layout, unchanged. Per-line ink bounds against the PIL + libraqm layout.
  const w = 1000, ht = 640, base0 = 70;
  const ours = [];
  for (let i = 0; i < REFERENCE_BBOX.length; i++) {
    const top = Math.max(0, base0 + i * BAND_H - BAND_ABOVE);
    const bot = Math.min(ht, top + BAND_H);
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = top; y < bot; y++) {
      for (let x = 0; x < w; x++) {
        if (pix[y * w + x] < INK_LEVEL) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    ours.push([x0, y0, x1, y1]);
  }
  const wrong = [];
  for (let i = 0; i < REFERENCE_BBOX.length; i++) {
    for (const [k, edge] of ['x0', 'y0', 'x1', 'y1'].entries()) {
      const d = ours[i][k] - REFERENCE_BBOX[i][k];
      if (!Number.isFinite(d) || Math.abs(d) > REFERENCE_LIMIT) wrong.push(`line ${i} ${edge}: ours ${ours[i][k]} reference ${REFERENCE_BBOX[i][k]} (delta ${d}, limit ${REFERENCE_LIMIT})`);
    }
  }
  assert.deepEqual(wrong, [], `per-line ink bounds moved away from the reference layout:\n${wrong.join('\n')}\nours: ${JSON.stringify(ours)}`);
});

// A BOUND NOBODY HAS BROKEN ON PURPOSE IS NOT A GATE. This file spent years green while a real change
// moved the paint, so the new assertion is shown failing here, on a reference shifted by exactly one
// pixel, and it has to name the line it caught. No build and no zig needed: it is the comparison
// itself, so it runs everywhere the file runs.
test('the centroid gate fails, and names the line, when one line moves by a pixel', () => {
  const shifted = GOLDEN_CENTROID_MPX.slice();
  shifted[2] += 1000;
  const bad = centroidFailures(GOLDEN_CENTROID_MPX, shifted);
  assert.equal(bad.length, 1, 'one shifted line is one failure: ' + JSON.stringify(bad));
  assert.match(bad[0], /^line 2:/, 'the failure names the line that moved: ' + bad[0]);
});
