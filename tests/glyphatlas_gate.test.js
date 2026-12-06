import { runUntil } from './_rununtil.js';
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
//    13603 for "محمد أشرف" at 160 px over the region the example measures. A draw that misses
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
const GOLDEN_WORD_INK = 13603;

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
async function buildAndRun(app, name, loops = false, t = null) {
  const out = join(dir, name);
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app, '--backend=llvm', `--link=${shimLib()}`, '--cap=env', `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root, timeout: 240000 });
  assert.equal(b.status, 0, b.stderr);
  // The example's numbers go through a block-buffered stdout, and the atlas example is stopped
  // rather than allowed to exit, so without line buffering its whole output dies in the buffer.
  // stdbuf -o0 is how the same run is done by hand; fall back to a plain run where it is missing.
  const hasStdbuf = spawnSync('stdbuf', ['--version'], { encoding: 'utf8' }).status === 0;
  const cmd = hasStdbuf ? 'stdbuf' : join(out, 'program');
  const args = hasStdbuf ? ['-o0', join(out, 'program')] : [];
  const env = { ...process.env, FB_DUMP: '' };
  let r;
  if (loops) {
    // The app loop never exits, so wait for the line the test reads, not for a fixed time. The
    // prebake takes about 2 s alone and 48 s on one core with 24 busy loops; the old fixed 25 s
    // window turned that into a failure. The cap fails only a program that has really stalled.
    r = await runUntil(cmd, args, { env, done: (o) => /^ink word=\d+ mixed=\d+ unknown=\d+\n/m.test(o), capMs: 300000 });
    if (t) t.diagnostic(`${name}: ink line after ${(r.elapsedMs / 1000).toFixed(1)} s (${r.reason})`);
    assert.notEqual(r.reason, 'cap', `${name} printed no ink line in 300 s:\n${r.stdout.slice(0, 800)}\n${r.stderr.slice(0, 400)}`);
  } else {
    r = spawnSync(cmd, args, { encoding: 'utf8', env, timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
    assert.equal(r.status, 0, r.stderr);
  }
  assert.ok(r.stdout.includes('\n') || r.stdout.length > 0, `no output from ${name}: ${r.stderr}`);
  return r.stdout;
}

test('the atlas draws the word with the golden ink', { skip: !zig ? 'set RUU_ZIG' : false }, async (t) => {
  const out = await buildAndRun(atlas, 'atlas', true, t);
  const line = out.split('\n').find((l) => l.startsWith('ink word='));
  assert.ok(line, `no ink line in the example output:\n${out.slice(0, 800)}`);
  const m = line.match(/^ink word=(\d+) mixed=(\d+) unknown=(\d+)$/);
  assert.ok(m, `unexpected ink line: ${line}`);
  assert.equal(Number(m[1]), GOLDEN_WORD_INK, 'ink pixels of the atlas-drawn word');
  assert.ok(Number(m[2]) > 0, 'the mixed RTL/LTR line drew nothing');
  assert.ok(Number(m[3]) > 0, 'the deliberate missing-glyph box drew nothing');
});

test('the fill gate differs in no pixel across six shapes', { skip: !zig ? 'set RUU_ZIG' : false }, async (t) => {
  const out = await buildAndRun(probe, 'probe', false, t);
  const gates = out.split('\n').filter((l) => l.startsWith('gate '));
  const perShape = gates.filter((l) => l.includes(': differing pixels '));
  assert.equal(perShape.length, 6, `expected six gate lines, got:\n${gates.join('\n')}`);
  for (const l of perShape) assert.match(l, /: differing pixels 0$/, `a shape differs: ${l}`);
  const total = gates.find((l) => l.startsWith('gate total differing pixels: '));
  assert.ok(total, 'no gate total line');
  assert.match(total, /^gate total differing pixels: 0 \(AET on is true\)$/, total);
});
