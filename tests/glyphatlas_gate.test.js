import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// Two things the glyph atlas and the edge table must keep true, checked without a person
// looking at a screenshot.
//
// 1. Ink. The atlas example draws one word through the atlas and counts the pixels it painted:
//    13734 for "محمد أشرف" at 160 px over the region the example measures. A draw that misses
//    the canvas, loses a glyph, or bakes an empty bitmap still reports a fast time - the ink
//    count is what makes the timings in that example a result, so it is the number to hold.
//    The mixed line and the deliberate missing-box line are asserted to have ink, not to have
//    an exact count: their content is allowed to change, their being drawn is not.
//
// 2. The fill gate. paths::fill_rule draws every shape twice on one canvas, once with the full
//    scan and once with the active edge table, and counts differing pixels. An edge table is a
//    reordering of the same work, so any difference at all is a tie, a horizontal edge or a
//    subscanline boundary being handled differently. Zero across the six shapes - a glyph, a
//    rectangle on subscanline boundaries, a triangle with its apex on one, a self-intersecting
//    bowtie, coincident duplicate edges, and a zigzag with many edges on one scanline - is what
//    justified changing the fill at all. The gate is only meaningful with the table switched
//    on, so that is asserted too.
//
// The timings those two programs also print (glyph fill, bake, prebake) are one machine's
// measurements. They stay in the commit messages, labelled as such; asserting them here would
// make this file red on a slower box for no reason.
// A COVERAGE COUNT, NOT A PIXEL COUNT, and that is why it is allowed to move at all. The number is the
// ink the atlas-drawn word paints, summed over the region the example measures. It moved from 13603 to
// 13734 when the text fill started resolving a pen position in 1/16 px (`1b319093`) and then split the
// fill's two axes (`51329f0e`). It is pinned because a draw that loses a glyph or paints nothing still
// reports a fast time; it is not pinned as a hash of the renderer.
//
// THE RULE FOR MOVING IT, so that a future +131 is a question and not an automatic bump: a new reading
// is accepted only with the evidence this one carried - the split of the differing pixels between glyph
// boundaries and stroke interiors, the ink gained against the ink lost, and the six-shape fill gate
// still at zero. A doubled or overlapping draw is one-directional and inside the strokes; a fill that
// resolves its edges more finely trades pixels at the outlines. The 13603 -> 13734 re-pin was 6,986 of
// 7,807 differing pixels on a glyph boundary against 821 inside a stroke, with 902 ink pixels gained
// against 356 lost, the fill gate still zero, and every tree's reading recorded in the commit that
// made it.
//
// WHAT IT ALSO SETTLES, which was an open design question with three legitimate answers: a glyph origin
// may land at a fractional x and is rasterised with coverage, the same way the edge anti-aliasing
// already handles shapes - not snapped to whole pixels, and not positioned fractionally with a mask
// that is then snapped. tests/text_subpixel.test.js and tests/subpixel_position.test.js hold the
// per-phase numbers; examples/gfxq/scene8.ruu tile 7 states the decision in the reference scene.
const GOLDEN_WORD_INK = 13734;

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const zig = process.env.RUU_ZIG || (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const atlas = join(root, 'examples', 'android-atlas', 'main.ruu');
const probe = join(root, 'examples', 'android-atlas', 'probe.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-glyphatlas-gate-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function shimLib() {
  if (process.env.RUU_SHIMENV && existsSync(process.env.RUU_SHIMENV)) return process.env.RUU_SHIMENV;
  const o = join(dir, 'shim_env.o');
  const r = spawnSync(zig, ['cc', '-O2', '-c', join(root, 'fb', 'shim_env.c'), '-o', o], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return o;
}

// Both programs print their numbers before they hand the frame to the shim, and the atlas
// example then sits in the app loop the real program runs (`while true { sleep(500) }`), so it
// is never going to exit on its own. Run it, take the output, and stop it: the exit status of a
// program that is meant to stay up says nothing about whether the draw worked. The window is
// long enough for the example's own prebake measurements (about 2 s of baking at two sizes) to
// finish before it reaches the loop.
function buildAndRun(app, name, loops = false) {
  const out = join(dir, name);
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app, '--backend=llvm', `--link=${shimLib()}`, '--cap=env', `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root, timeout: 240000 });
  assert.equal(b.status, 0, b.stderr);
  // The example's numbers go through a block-buffered stdout, and the atlas example is stopped
  // rather than allowed to exit, so without line buffering its whole output dies in the buffer.
  // stdbuf -o0 is how the same run is done by hand; fall back to a plain run where it is missing.
  const hasStdbuf = spawnSync('stdbuf', ['--version'], { encoding: 'utf8' }).status === 0;
  const cmd = hasStdbuf ? 'stdbuf' : join(out, 'program');
  const args = hasStdbuf ? ['-o0', join(out, 'program')] : [];
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, FB_DUMP: '' }, timeout: loops ? 25000 : 120000, maxBuffer: 32 * 1024 * 1024 });
  if (!loops) assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('\n') || r.stdout.length > 0, `no output from ${name}: ${r.stderr}`);
  return r.stdout;
}

test('the atlas draws the word with the golden ink', { skip: !zig ? 'set RUU_ZIG' : false }, () => {
  const out = buildAndRun(atlas, 'atlas', true);
  const line = out.split('\n').find((l) => l.startsWith('ink word='));
  assert.ok(line, `no ink line in the example output:\n${out.slice(0, 800)}`);
  const m = line.match(/^ink word=(\d+) mixed=(\d+) unknown=(\d+)$/);
  assert.ok(m, `unexpected ink line: ${line}`);
  assert.equal(Number(m[1]), GOLDEN_WORD_INK, 'ink pixels of the atlas-drawn word');
  assert.ok(Number(m[2]) > 0, 'the mixed RTL/LTR line drew nothing');
  assert.ok(Number(m[3]) > 0, 'the deliberate missing-glyph box drew nothing');
});

test('the fill gate differs in no pixel across six shapes', { skip: !zig ? 'set RUU_ZIG' : false }, () => {
  const out = buildAndRun(probe, 'probe');
  const gates = out.split('\n').filter((l) => l.startsWith('gate '));
  const perShape = gates.filter((l) => l.includes(': differing pixels '));
  assert.equal(perShape.length, 6, `expected six gate lines, got:\n${gates.join('\n')}`);
  for (const l of perShape) assert.match(l, /: differing pixels 0$/, `a shape differs: ${l}`);
  const total = gates.find((l) => l.startsWith('gate total differing pixels: '));
  assert.ok(total, 'no gate total line');
  assert.match(total, /^gate total differing pixels: 0 \(AET on is true\)$/, total);
});
