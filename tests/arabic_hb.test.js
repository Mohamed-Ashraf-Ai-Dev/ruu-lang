// Arabic shaping against a HarfBuzz reference. Unlike examples/kit-demo-ar/arabictest.ruu, which only
// prints our glyph ids, this compares our output with reference output that is committed:
// tests/arabic_hb/hb_reference_64px.txt, produced by tools/gen_arabic_hb_ref.py (HarfBuzz via
// uharfbuzz). The claim this test can make is NARROW and it is stated here on purpose:
//   - 360 strings (examples/kit-demo-ar/corpus_data.ruu), nothing else
//   - ONE font (amiri_subset.ttf), ONE size (positions at 64 px), default features
//   - bidi runs: each string is split by UAX#9 level in an RTL paragraph and each run is shaped in its own
//     direction, so digits (level 2) form an LTR run; #38-#40 compare a digit run in logical order on both sides
//   - positions are compared with a 0.5 px tolerance at 64 px
// Three tests:
//   1. glyph ids: strict, all 360 strings (the arabictest path: GSUB + bidi post-pass).
//   2. position regression: no string outside tests/arabic_hb/known_position_diffs.txt may diverge.
//   3. position parity: strict, all 360. It is a TODO while known_position_diffs.txt is not empty:
//      node:test reports it as todo with the count, and CI does not go red for it. It is NOT green.
// Needs RUU_ZIG and RUU_SHIMENV (libshimenv.a built from fb/shim_env.c), like tests/kitwidgets.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = process.env.RUU_SHIMENV;
const root = new URL('..', import.meta.url).pathname;
const skip = (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and RUU_SHIMENV';
const TOL_PX = 0.5, PX = 64;

const refTxt = readFileSync(join(root, 'tests/arabic_hb/hb_reference_64px.txt'), 'utf8').split('\n');
const upem = Number(/upem (\d+)/.exec(refTxt[0])[1]);
const knownTxt = readFileSync(join(root, 'tests/arabic_hb/known_position_diffs.txt'), 'utf8').split('\n');
const known = new Set(knownTxt.filter((l) => /^\d+/.test(l)).map((l) => Number(l.split(/\s+/)[0])));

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
  const b = spawnSync('node', [join(root, 'bin/ruu.js'), 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`],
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

test('arabic vs HarfBuzz: glyph ids, 360 strings, strict', { skip }, () => {
  const { G } = ours();
  const bad = [];
  for (let i = 0; i < 360; i++) if (JSON.stringify(G.get(i)) !== JSON.stringify(refG.get(i))) bad.push(i);
  assert.equal(G.size, 360);
  assert.deepEqual(bad, [], `${bad.length} of 360 strings differ in glyph ids: ${bad.join(',')}`);
});

test('arabic vs HarfBuzz: positions, no divergence outside the known list', { skip }, (t) => {
  const { P } = ours();
  const diff = [];
  for (let i = 0; i < 360; i++) if (posDiff(P, i)) diff.push(i);
  const fresh = diff.filter((i) => !known.has(i));
  const stale = [...known].filter((i) => !diff.includes(i));
  const events = diff.reduce((n, i) => n + posEvents(P, i), 0);
  // The unit here is a glyph position outside the 0.5 px tolerance, after converting our 26.6
  // fixed-point x and y to the reference's font units. It is not the same unit as "a string that
  // differs", and a note that quotes a number of positions has to say which rule produced it: this
  // line is that rule's count, and the llvm build and the interpreter produce identical positions
  // (checked on e807b57: 0 of 343 strings disagreed between the two backends).
  t.diagnostic(`positions: ${diff.length} of 360 strings differ, ${events} glyph positions outside 0.5 px (known list: ${known.size}); new: ${fresh.length}; fixed but still listed: ${stale.length}`);
  assert.deepEqual(fresh, [], `new position divergences: ${fresh.map((i) => i + ' (' + posDiff(P, i) + ')').join('; ')}`);
  // The list is an allow-list, so it has to be exact in both directions. Checking only for new
  // divergences let it report completeness without containing everything: a string that got fixed
  // stayed listed and nobody noticed, and a list that is wrong in the other direction is how a
  // count in a release note stops matching the run it came from.
  assert.deepEqual(stale, [], `listed as differing but they now match: ${stale.join(',')} - delete those lines from tests/arabic_hb/known_position_diffs.txt`);
});

test('arabic vs HarfBuzz: positions, all 360 strings, strict',
  { skip, todo: known.size > 0 && `${known.size} of 360 strings differ from HarfBuzz, see tests/arabic_hb/known_position_diffs.txt` }, () => {
  const { P } = ours();
  const diff = [];
  for (let i = 0; i < 360; i++) if (posDiff(P, i)) diff.push(i);
  assert.equal(diff.length, 0, `${diff.length} of 360 strings differ in position`);
});
