// The nearest rotation takes the FLOOR of the source coordinate, proved on the pixels, and the
// proof is wired to a test.
//
// WHY THIS FILE EXISTS. The fix landed and the probe did not come with a runner:
// tests/rotate_nearest/main.ruu has been in the tree since the nearest path first changed its
// rounding, and `git grep -n rotate_nearest` found it mentioned only in comments. A probe nothing
// runs is an instrument on a shelf: a wrong sampler would pass every gate in the pool, because the
// only invariant that looks at this path is tile 8's "the nearest row holds exactly 2 values at
// every non-zero angle" - and a rounding sampler and a truncating one hold 2 values too. That is
// the whole lesson of the defect: the statistic was invariant under the thing it was supposed to
// catch.
//
// WHICH SPELLING, AND WHY IT IS NOT A MATTER OF TASTE. A pixel is the unit square [i, i+1), so its
// centre is at i + 0.5. A destination pixel's centre is j + 0.5; mapping it back gives a source
// coordinate x, and nearest-neighbour picks the source pixel whose CENTRE is nearest x - the i
// minimising |x - (i + 0.5)| - which, for any x that is not exactly a half-integer, is floor(x).
// round(x) is the answer under the POINT model, where pixel centres sit on the integers. This tree
// uses the square model in its coverage arithmetic and everywhere else, so floor is the spelling
// that agrees with the rest of the language. floor with the source centre at size/2 and round with
// the centre at (size-1)/2 give the IDENTICAL picture and are one model in two spellings; round
// with the centre left at size/2 is neither, and that hybrid is what this tree carried between
// 17 and 28 December, which is what the mutation half below reproduces.
//
// WHAT IS GRADED. The probe rotates a 30x30 source whose every cell holds a different value
// (1 + (8x + y) % 200) at 0, 15, 16, 30 and 45 degrees into a 43x43 destination, and prints every
// destination pixel. This file recomputes each one from the geometry alone - destination centre,
// rotate back, the source cell it lands in - with the nearest rule being the FLOOR, `fx >> 16` on
// the 16.16 coordinate. A destination pixel outside the source square is background (0).
//
// BOTH HALVES, so the file proves it can fail. Half one builds the real engine and requires zero
// mismatches at every angle, plus the 0-degree control: a straight copy must not move, so an
// axis-aligned rotate has to reproduce the source exactly. Half two builds a MUTATED copy of
// engine/gpu with the two nearest lines changed to round and requires the documented 703 of 1849
// mismatches at 15 degrees. If the mutation half ever passes with zero, the first half is
// measuring nothing.
//
// THE 703 DOES NOT SAY WHICH WAY, WHICH IS WHY THIS FILE USED TO ARGUE WITH ITSELF. The two
// samplers differ in exactly 703 of 1849 pixels at 15 degrees, so "the other sampler produces 703
// mismatches" reads identically in both directions: the number is symmetric and the DIRECTION is
// the whole content of the assertion. The assertion that needs no number is in
// tests/rotate_edge.test.js - a quarter turn of a square is that square, 900 of 900 - which is
// true under both consistent spellings and false under the hybrid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const skip = (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim';

const SIZE = 30, SIDE = 43, HS = Math.floor(SIZE / 2), HD = Math.floor(SIDE / 2);
// 65536 = 1.0 in 16.16; 63367 = cos15, 16962 = sin15, 56756 = cos30, 32768 = sin30, 46341 = cos45.
// The probe tags two of these "15" and "16" and passes the SAME cos and sin for both, so this file
// grades them as what they are - one angle measured twice - rather than pretending 16 degrees is
// a separate case. A real 16 degrees would be cosfp 62981, sinfp 18024 (16 * 65536 / 360 * 2pi, the
// same way 63367/16962 was derived for 15); the probe's "16" row carries 15's numbers, which is why
// it matches 15 exactly and why changing it would move numbers other rows cite.
const ANGLES = [
  { tag: '0', cosfp: 65536, sinfp: 0 },
  { tag: '15', cosfp: 63367, sinfp: 16962 },
  { tag: '16', cosfp: 63367, sinfp: 16962 },
  { tag: '30', cosfp: 56756, sinfp: 32768 },
  { tag: '45', cosfp: 46341, sinfp: 46341 },
];

const srcValue = (x, y) => 1 + ((x * 8 + y) % 200);

// The reference, from the geometry alone: which source cell a destination pixel's centre maps
// back to, floored. BigInt because the products are 16.16 fixed point and the shift is arithmetic.
function refMap(cosfp, sinfp) {
  const map = [];
  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      const ox = BigInt(i - HD), oy = BigInt(j - HD);
      const u = ox * BigInt(cosfp) + oy * BigInt(sinfp);
      const v = -ox * BigInt(sinfp) + oy * BigInt(cosfp);
      const fx = u + BigInt(HS) * 65536n, fy = v + BigInt(HS) * 65536n;
      const x = Number(fx >> 16n), y = Number(fy >> 16n);
      map.push(x < 0 || y < 0 || x >= SIZE || y >= SIZE ? 0 : srcValue(x, y));
    }
  }
  return map;
}

// Runs the probe against the gfx module in `moduleRoot`, returns tag -> array of red values.
function probe(moduleRoot, dir) {
  const out = join(dir, 'p');
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build',
    join(root, 'tests', 'rotate_nearest', 'main.ruu'), '-o', out, '--backend=llvm',
    `--link=${SHIM}`, `--module-root=${moduleRoot}`, '--cap=args'],
    { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: dir, timeout: 60000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const seen = new Map();
  for (const m of String(r.stdout).matchAll(/a=(\w+) i=(\d+) j=(\d+) r=(\d+) g=(\d+)/g)) {
    const [, tag, i, j, red, green] = m;
    assert.equal(red, green, `the source is grey, so r and g must agree: tag ${tag} i=${i} j=${j}`);
    if (!seen.has(tag)) seen.set(tag, new Array(SIDE * SIDE));
    seen.get(tag)[Number(j) * SIDE + Number(i)] = Number(red);
  }
  assert.equal(seen.size, ANGLES.length, `the probe printed ${seen.size} angles, not ${ANGLES.length}`);
  for (const [tag, px] of seen) {
    assert.equal(px.filter((v) => v !== undefined).length, SIDE * SIDE,
      `angle ${tag}: ${px.filter((v) => v !== undefined).length} of ${SIDE * SIDE} destination pixels printed`);
  }
  return seen;
}

function mismatches(seen, cosfp, sinfp) {
  const ref = refMap(cosfp, sinfp);
  let bad = 0;
  for (let k = 0; k < ref.length; k++) if (ref[k] !== seen[k]) bad++;
  return bad;
}

test('the nearest rotate lands on the cell the geometry says, floored, at every angle', { skip }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-rot-nearest-'));
  test.after(() => rmSync(d, { recursive: true, force: true }));
  const seen = probe(join(root, 'engine', 'gpu'), d);

  // The control first: at 0 degrees the rotation is a straight copy, so every destination pixel is
  // the source cell at the same offset. If this fails nothing below means anything.
  const zero = seen.get('0');
  const straight = refMap(65536, 0);
  assert.equal(mismatches(zero, 65536, 0), 0,
    'the 0-degree control must reproduce the source exactly; it did not, so the harness is wrong');

  for (const a of ANGLES) {
    assert.equal(mismatches(seen.get(a.tag), a.cosfp, a.sinfp), 0,
      `angle ${a.tag}: the render must be the FLOORED nearest map at every one of the ${SIDE * SIDE} destination pixels`);
  }
});

test('a rounding sampler fails this test, and by the documented number', { skip }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-rot-mut-'));
  test.after(() => rmSync(d, { recursive: true, force: true }));
  const gpu = join(d, 'gpu');
  cpSync(join(root, 'engine', 'gpu'), gpu, { recursive: true });
  const file = join(gpu, 'gfx.llvm.ruu');
  const before = readFileSync(file, 'utf8');
  const after = before
    .replace('let xnr = (fx >> 16) as int32;', 'let xnr = ((fx + 32768) >> 16) as int32;')
    .replace('let ynr = (fy >> 16) as int32;', 'let ynr = ((fy + 32768) >> 16) as int32;');
  assert.notEqual(after, before, 'the two nearest lines were not found, so the mutation changed nothing');
  writeFileSync(file, after);

  const seen = probe(gpu, d);
  assert.equal(mismatches(seen.get('0'), 65536, 0), 0,
    'the mutation must leave the 0-degree control alone: a straight copy does not sample between cells');
  // 703 of 1849 was measured when the defect was found; the same number is what a revert produces.
  assert.equal(mismatches(seen.get('15'), 63367, 16962), 703,
    'swapping the floor for a round - the hybrid main carried between 17 and 28 December - must produce the 703 mismatches this picture is 703 pixels away from');
  assert.ok(mismatches(seen.get('45'), 46341, 46341) > 0,
    'the rounding sampler must fail at 45 degrees too, or the mutation is not being reproduced');
});
