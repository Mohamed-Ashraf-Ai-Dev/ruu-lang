// The pure shaper (shape.ruu, over ttf.ruu and bidi.ruu) against the HarfBuzz reference on every
// backend, with no canvas anywhere in the program: tests/shape_corpus/prog.ruu prints the layout of
// the arabic_hb corpus, and each backend's positions are held to the committed reference
// (tests/arabic_hb/hb_reference_64px.txt, 0.5 px at 64 px, the arabic_hb rule) AND to each other.
//   js, wasm, llvm: every string, byte-identical output across the three.
//   interpreter:    a named slice: every index that is a multiple of 12, plus 38 to 42 (the digit
//                   runs and the two LTR strings). The full corpus takes the interpreter about 40 s,
//                   which is a test that gets skipped; the slice is deterministic and its lines must
//                   equal the same lines of the llvm output.
// The corpus size is COUNTED from examples/kit-demo-ar/corpus_data.ruu, never written down here. It
// was written down as 360, a string was added, and five tests went red counting a corpus that had
// moved - the guard in arabictest.ruu even printed "update the constant and the parity baseline
// together" and only half of that was done. The reference file cannot be derived (it is HarfBuzz's
// output), so it is compared to the counted size instead: same number, both directions, one place.
// Counts per backend are printed as diagnostics so a report can quote them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, copyFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const ZIG = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-shapecorpus-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, [join(root, 'bin/ruu.js'), ...a], { encoding: 'utf8', timeout: 110000, env: { ...process.env, RUU_ZIG: ZIG } });
for (const f of ['font_data.ruu', 'corpus_data.ruu']) copyFileSync(join(root, 'examples/kit-demo-ar', f), join(dir, f));
copyFileSync(join(root, 'tests/shape_corpus/prog.ruu'), join(dir, 'prog.ruu'));
const prog = join(dir, 'prog.ruu');
// The interpreter's copy: the same file with the one `slice` line flipped.
const sliceDir = join(dir, 'slice');
mkdirSync(sliceDir);
for (const f of ['font_data.ruu', 'corpus_data.ruu']) copyFileSync(join(dir, f), join(sliceDir, f));
const src = readFileSync(prog, 'utf8');
assert.equal(src.split('let slice = false;').length, 2, 'prog.ruu must hold exactly one slice switch');
writeFileSync(join(sliceDir, 'prog.ruu'), src.replace('let slice = false;', 'let slice = true;'));
const corpusSrc = readFileSync(join(root, 'examples/kit-demo-ar/corpus_data.ruu'), 'utf8');
const N = (corpusSrc.match(/\bv\.push\(/g) ?? []).length;
const SLICE = [];
for (let i = 0; i < N; i++) if (i % 12 === 0 || (i >= 38 && i <= 42)) SLICE.push(i);

const refTxt = readFileSync(join(root, 'tests/arabic_hb/hb_reference_64px.txt'), 'utf8').split('\n');
const upem = Number(/upem (\d+)/.exec(refTxt[0])[1]);
const refP = new Map();
for (const l of refTxt) if (l.startsWith('P ')) { const p = l.split(' '); refP.set(Number(p[1]), p.slice(2).filter(Boolean).map((t) => t.split(':').map(Number))); }

const parse = (out) => {
  const P = new Map();
  for (const l of out.split('\n')) {
    const p = l.split(' ');
    if (p[0] !== 'P') continue;
    const n = p.slice(2).filter(Boolean).map(Number), g = [];
    for (let i = 0; i + 2 < n.length; i += 3) g.push([n[i], n[i + 1], n[i + 2]]);
    P.set(Number(p[1]), g);
  }
  return P;
};
const diffOf = (P, i) => {
  const o = P.get(i), r = refP.get(i);
  if (!o || !r) return 'missing';
  if (o.length !== r.length || o.some((g, k) => g[0] !== r[k][0])) return 'glyph sequence differs';
  const tol = (0.5 * upem) / 64;
  for (let k = 0; k < o.length; k++) {
    const dx = Math.abs((o[k][1] * upem) / (64 * 256) - r[k][1]), dy = Math.abs((o[k][2] * upem) / (64 * 256) - r[k][2]);
    if (dx > tol || dy > tol) return `glyph ${k}: dx ${((dx * 64) / upem).toFixed(2)} px, dy ${((dy * 64) / upem).toFixed(2)} px`;
  }
  return null;
};

test('the parity reference and the corpus are the same size, index for index', () => {
  const idx = refTxt.filter((l) => l.startsWith('P ')).map((l) => Number(l.split(' ')[1]));
  assert.equal(idx.length, N, `tests/arabic_hb/hb_reference_64px.txt carries ${idx.length} P lines for a corpus of ${N} strings - regenerate it with tools/gen_arabic_hb_ref.py, do not move the count alone`);
  assert.deepEqual(idx, [...Array(N).keys()], 'the reference covers every corpus index exactly once, in order');
});

const outs = {};
function fast(be) {
  if (outs[be]) return outs[be];
  const out = join(dir, 'o-' + be);
  const b = ruu('build', prog, `--backend=${be}`, `--out=${out}`);
  assert.equal(b.status, 0, `${be}: ${b.stdout}${b.stderr}`);
  const r = be === 'llvm' ? spawnSync(join(out, 'program'), [], { encoding: 'utf8', maxBuffer: 1 << 26 }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, r.stderr);
  return (outs[be] = r.stdout);
}

for (const be of ['js', 'wasm', 'llvm']) {
  test(`shape: all ${N} corpus strings on ${be} match HarfBuzz`, { skip: !ZIG && be !== 'js' && 'needs RUU_ZIG' }, (t) => {
    const P = parse(fast(be));
    const bad = [];
    for (let i = 0; i < N; i++) if (diffOf(P, i)) bad.push(`${i} (${diffOf(P, i)})`);
    t.diagnostic(`${be}: ${P.size} strings, ${P.size - bad.length} match the reference, ${bad.length} differ`);
    assert.equal(P.size, N);
    assert.deepEqual(bad, []);
  });
}

test('shape: js, wasm and llvm print the same bytes', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const a = fast('js');
  for (const be of ['wasm', 'llvm']) assert.equal(fast(be), a, `${be} prints different bytes than js`);
});

test(`shape: the interpreter slice (${SLICE.length} named strings) matches HarfBuzz and the llvm lines`, { skip: !ZIG && 'needs RUU_ZIG' }, (t) => {
  // Every multiple of 12 below N, plus 38..42: derived, so the slice follows the corpus.
  assert.equal(SLICE.length, Math.ceil(N / 12) + 5);
  const r = ruu('run', join(sliceDir, 'prog.ruu'));
  assert.equal(r.status, 0, r.stderr);
  const P = parse(r.stdout);
  assert.deepEqual([...P.keys()], SLICE, 'the slice is exactly the named strings');
  const bad = SLICE.filter((i) => diffOf(P, i));
  t.diagnostic(`interp: ${P.size} strings (slice), ${P.size - bad.length} match the reference, ${bad.length} differ`);
  assert.deepEqual(bad, []);
  const full = fast('llvm').split('\n').filter((l) => l.startsWith('P '));
  const mine = r.stdout.split('\n').filter((l) => l.startsWith('P '));
  assert.deepEqual(mine, SLICE.map((i) => full[i]), 'the interpreter prints the same lines as llvm for the same strings');
});
