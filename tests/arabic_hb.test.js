// Arabic shaping against a HarfBuzz reference. Unlike examples/kit-demo-ar/arabictest.ruu, which only
// prints our glyph ids, this compares our output with reference output that is committed:
// tests/arabic_hb/hb_reference_64px.txt, produced by tools/gen_arabic_hb_ref.py (HarfBuzz via
// uharfbuzz). The claim this test can make is NARROW and it is stated here on purpose:
//   - 361 strings (examples/kit-demo-ar/corpus_data.ruu), nothing else. #361 is "من اليمين", the
//     Arabic line the kit's widget pixel fixture draws, added so that picture's Arabic is held to an
//     independent renderer and not only to its own pixels
//   - ONE font (amiri_subset.ttf), ONE size (positions at 64 px), default features
//   - bidi runs: each string is split by UAX#9 level in an RTL paragraph and each run is shaped in its own
//     direction, so digits (level 2) form an LTR run; #38-#40 compare a digit run in logical order on both sides
//   - positions are compared with a 0.5 px tolerance at 64 px
// Two tests:
//   1. glyph ids: strict, all 361 strings (the arabictest path: GSUB + bidi post-pass).
//   2. positions: strict, all 361 strings, no allow-list. The allow-list this file used to carry,
//      tests/arabic_hb/known_position_diffs.txt, is gone: the runtime GPOS reader landed and every
//      group matches the font (tools/arabic_font_gate.py: 1833 positions judged, 0 failures, 0
//      unverified, 0 disputed). Re-adding an allow-list here is how a divergence stops being a bug.
// Needs RUU_ZIG only. It used to need RUU_SHIMENV (libshimenv.a, like tests/kitwidgets.test.js) just to
// satisfy a --link the program had no use for once ttf's outlines moved to ttfpath: arabicpos reaches no
// canvas, and the compiler refuses a --link with no extern to use it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const root = new URL('..', import.meta.url).pathname;
// Not a skip. This suite once read green while nothing shaped anything, because a missing toolchain
// turned it into a skip that the run still counted as fine. The toolchain is part of what the suite
// claims, so its absence is a failure that names the variable it wanted.
if (!ZIG) {
  throw new Error('arabic shaping needs RUU_ZIG (the zig compiler); it is unset');
}
const TOL_PX = 0.5, PX = 64;

const refTxt = readFileSync(join(root, 'tests/arabic_hb/hb_reference_64px.txt'), 'utf8').split('\n');
const upem = Number(/upem (\d+)/.exec(refTxt[0])[1]);

const refG = new Map(), refP = new Map();
for (const l of refTxt) {
  if (l.startsWith('G ')) { const p = l.split(' '); refG.set(Number(p[1]), p.slice(2).filter(Boolean).map(Number)); }
  if (l.startsWith('P ')) {
    const p = l.split(' ');
    refP.set(Number(p[1]), p.slice(2).filter(Boolean).map((t) => t.split(':').map(Number)));
  }
}

let cache = null;
function ours() {
  if (cache) return cache;
  const d = mkdtempSync(join(tmpdir(), 'ruu-arhb-'));
  const src = join(root, 'examples/kit-demo-ar/arabicpos.ruu');
  const b = spawnSync('node', [join(root, 'bin/ruu.js'), 'build', src, '-o', join(d, 'p'), '--backend=llvm'],
    { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d } }).stdout);
  const G = new Map(), P = new Map();
  for (const l of out.split('\n')) {
    const p = l.split(' ');
    if (p[0] === 'G') G.set(Number(p[1]), p.slice(2).filter(Boolean).map(Number));
    if (p[0] === 'P') {
      const n = p.slice(2).filter(Boolean).map(Number), g = [];
      for (let i = 0; i + 2 < n.length + 0; i += 3) g.push([n[i], n[i + 1], n[i + 2]]);
      P.set(Number(p[1]), g);
    }
  }
  cache = { G, P };
  return cache;
}

// How many glyph positions in string i are outside the tolerance. posDiff below stops at the first
// one because that is what a failure message needs; this counts them all, so a release note that
// quotes a number of differing positions quotes one this test printed rather than one somebody
// transcribed.
function posEvents(P, i) {
  const o = P.get(i), r = refP.get(i);
  if (!o || !r || o.length !== r.length || o.some((g, k) => g[0] !== r[k][0])) return 0;
  const tol = TOL_PX * upem / PX;
  let n = 0;
  for (let k = 0; k < o.length; k++) {
    const dx = Math.abs(o[k][1] * upem / (PX * 256) - r[k][1]);
    const dy = Math.abs(o[k][2] * upem / (PX * 256) - r[k][2]);
    if (dx > tol || dy > tol) n++;
  }
  return n;
}

// Why string i's positions differ from the reference, or null when they match.
function posDiff(P, i) {
  const o = P.get(i), r = refP.get(i);
  if (!o || !r) return 'missing';
  if (o.length !== r.length || o.some((g, k) => g[0] !== r[k][0])) return 'glyph sequence differs';
  const tol = TOL_PX * upem / PX;                 // px at 64 px -> font units
  for (let k = 0; k < o.length; k++) {
    const dx = Math.abs(o[k][1] * upem / (PX * 256) - r[k][1]);
    const dy = Math.abs(o[k][2] * upem / (PX * 256) - r[k][2]);
    if (dx > tol || dy > tol) return `glyph ${k} gid ${o[k][0]}: dx ${(dx * PX / upem).toFixed(2)} px, dy ${(dy * PX / upem).toFixed(2)} px`;
  }
  return null;
}

// The P line of string i on each side, in the reference's own units, so a failure shows the two
// glyph runs instead of a count and a string number. Ours is 26.6 fixed point at PX; the reference
// is font units, so both sides print as gid:x:y in font units and can be read side by side.
function ourPLine(P, i) {
  const o = P.get(i);
  if (!o) return 'missing';
  return o.map(([gid, x, y]) => `${gid}:${Math.round(x * upem / (PX * 256))}:${Math.round(y * upem / (PX * 256))}`).join(' ');
}

function refPLine(i) {
  const r = refP.get(i);
  if (!r) return 'missing';
  return r.map(([gid, x, y]) => `${gid}:${x}:${y}`).join(' ');
}

// The detail block for a failure: one string's two lines. Bounded, because a regression that breaks
// every string should not print 360 pairs; the count line above it still reports all of them.
const DETAIL_MAX = 5;
function posDetail(P, diff) {
  const shown = diff.slice(0, DETAIL_MAX).map((i) =>
    `\n  string ${i}\n    ours  P ${i} ${ourPLine(P, i)}\n    ref   P ${i} ${refPLine(i)}`).join('');
  const rest = diff.length > DETAIL_MAX ? `\n  (${diff.length - DETAIL_MAX} more differing strings not shown)` : '';
  return shown + rest;
}

test('arabic vs HarfBuzz: glyph ids, every corpus string, strict', () => {
  const { G } = ours();
  const bad = [];
  for (let i = 0; i < refG.size; i++) if (JSON.stringify(G.get(i)) !== JSON.stringify(refG.get(i))) bad.push(i);
  assert.equal(G.size, refG.size, 'every corpus string must be shaped and reported');
  assert.deepEqual(bad, [], `${bad.length} of 361 strings differ in glyph ids: ${bad.join(',')}`);
});

test('arabic vs HarfBuzz: positions, all 361 strings, strict', (t) => {
  const { P } = ours();
  const diff = [];
  for (let i = 0; i < refG.size; i++) if (posDiff(P, i)) diff.push(i);
  const events = diff.reduce((n, i) => n + posEvents(P, i), 0);
  // The unit here is a glyph position outside the 0.5 px tolerance, after converting our 26.6
  // fixed-point x and y to the reference's font units. It is not the same unit as "a string that
  // differs", and a note that quotes a number of positions has to say which rule produced it: this
  // line is that rule's count, and the llvm build and the interpreter produce identical positions
  // (checked on e807b57: 0 of 343 strings disagreed between the two backends).
  t.diagnostic(`positions: ${diff.length} of 361 strings differ, ${events} glyph positions outside 0.5 px`);
  // The failure path prints the two P lines for the strings that differ, so the next reader sees
  // the glyph runs rather than a count. The pass path prints only the count above - a test that
  // prints on success is noise.
  assert.deepEqual(diff, [], `${diff.length} of 361 strings differ in position: ${diff.map((i) => i + ' (' + posDiff(P, i) + ')').join('; ')}` + posDetail(P, diff));
});
