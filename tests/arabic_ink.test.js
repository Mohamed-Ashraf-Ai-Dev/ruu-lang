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
const GOLDEN_FNV64 = 16141617445185125928n;
const GOLDEN_INK = 8290;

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

test('Arabic draw path paints the golden ink', () => {
  // No skip: a golden that does not run is a golden nobody checks, and this one read green that way.
  assert.ok(zig, 'the ink golden needs RUU_ZIG (or a zig on PATH); its absence fails, it does not skip');
  const shim = shimLib();
  const out = join(dir, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app, '--backend=llvm', `--link=${shim}`, '--cap=env', `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root, timeout: 180000 });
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
  assert.equal(Number(inkLine.slice(4)), GOLDEN_INK, 'ink pixel count');
  assert.equal(h, GOLDEN_FNV64, 'golden ink hash');
});
