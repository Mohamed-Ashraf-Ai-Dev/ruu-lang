// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// THE DECLARED TOTAL, ON A ROW WHOSE RATE IS CLEAN. Every judgement the leak tools had before this
// one was a rate: the pair equality on a freed row, the floor on a declared leak, the per-iteration
// ceiling on a clean construct. A rate cancels a constant, so a block allocated once and never freed
// reads the same at n and at 2n and clears all three.
//
// The caps were added on 24 Dec and were inert for a day's worth of the same afternoon: `capBytes`
// was only MEASURED for `kind: 'bounded'` rows (tools/leak-check.mjs), only COMPARED inside the
// bounded branch of the shared judge (tools/leak/verdict.mjs), and only COUNTED by the gate for
// `kind: 'bounded'` rows (tools/leak-gate.mjs). A freed row carrying a cap was measured nowhere,
// judged nowhere and counted nowhere - a declaration that could not fail.
//
// These tests are written against the path that was broken, not against the path that always worked:
// the first case below FAILS on the code before the fix (it returns 'zero') and passes after it. A
// test that only showed a bounded row going red would have passed on the broken code and shipped the
// hole a second time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { judge, capVerdict, rssResolution, rssUndecidable, PAGE_SWING_BYTES } from '../tools/leak/verdict.mjs';
import { SHAPES } from '../tools/leak/shapes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// A freed row whose rate is exactly zero and whose total is over the cap it declares. This is the
// shape the cap exists for: nothing per iteration, a fixed number of bytes once. The numbers come
// from examples/leak/once_at_module_scope.ruu, where a module-level Vec is filled once and never
// dropped: 4,330 B with it, 4,266 B without, and a rate of 0.00 B/iteration either way.
const freedOverCap = {
  expect: 'freed', rowN: 10000, blocksPer: 0, bytesPer: 0, allocsPer: 2,
  capBytes: 4262, atN: 10000, boundedBytes: 4350, boundedAt: 10000,
};

// THE OTHER SIDE OF A DECLARED TOTAL, added 2 Jan with the map arena chunk's rows. Until then a row
// could declare a cap and only ever be red for growing: a total that FALLS - the chunk starting to be
// freed, or the fixture quietly ceasing to take nodes - passed the cap with a smaller number in it.
// floorBytes is the same number as the cap on these rows, because the cap IS the measurement.
const chunkUnderFloor = {
  kind: 'bounded', expect: 'leak', rowN: 66000, blocksPer: 0, bytesPer: 0, allocsPer: 1,
  floorBytes: 4788364, capBytes: 4788364, atN: 66000, boundedBytes: 3215500, boundedAt: 66000,
};

test('a declared total that falls under its floor is a red, not a smaller cap', () => {
  const verdict = judge(chunkUnderFloor);
  assert.match(verdict, /^UNDER ITS DECLARED TOTAL/);
  assert.match(verdict, /3215500 B at n=66000/);
  assert.match(verdict, /declared at least 4788364 B/);
});

test('a declared total exactly on its floor and cap is declared, and names the band', () => {
  const verdict = judge({ ...chunkUnderFloor, boundedBytes: 4788364 });
  assert.match(verdict, /^bounded, declared/);
  assert.match(verdict, /declared 4788364\.\.4788364 B/);
});

test('a freed row over the total it declares is a cap breach, not a zero', () => {
  const verdict = judge(freedOverCap);
  assert.match(verdict, /^LEAK OVER ITS CAP/, `expected a cap breach, got: ${verdict}`);
  assert.match(verdict, /4350 B at n=10000/, 'the message must carry the number it read');
  assert.match(verdict, /cap 4262 B/, 'the message must carry the cap it was judged against');
});

test('a freed row at its cap is still zero, so the cap does not turn a clean row red', () => {
  assert.equal(judge({ ...freedOverCap, boundedBytes: 4262 }), 'zero');
});

test('a freed row that declares a cap nobody measured is not a pass', () => {
  const { boundedBytes, ...noTotal } = freedOverCap;
  const verdict = judge(noTotal);
  assert.match(verdict, /^CAP NOT MEASURED/);
});

test('a freed row with no cap keeps the judgement it always had', () => {
  const { capBytes, atN, boundedBytes, boundedAt, ...plain } = freedOverCap;
  assert.equal(judge(plain), 'zero');
  assert.match(judge({ ...plain, blocksPer: 0.5 }), /^LEAK \(exact counter\)/);
});

test('a declared-leak row that is bounded keeps its own sentence', () => {
  const under = { expect: 'leak', kind: 'bounded', capBytes: 9000, boundedBytes: 4262, boundedAt: 10000 };
  assert.match(judge(under), /^bounded, declared \(4262 B at n=10000, cap 9000 B\)/);
  assert.match(judge({ ...under, capBytes: 100 }), /^LEAK OVER ITS CAP/);
});

test('the ceiling and the floor still speak for themselves', () => {
  const leaking = { expect: 'leak', blocksPer: 1.8, bytesPer: 30, floor: 30, floorBlocks: 0.9 };
  assert.equal(judge(leaking), 'leak, declared (floor 30)');
  assert.match(judge({ ...leaking, blocksPer: 0.1, bytesPer: 1 }), /^LEAK MISSING/);
  const clean = { expect: 'leak', blocksPer: 2.5, bytesPer: 30, floor: 19, floorBlocks: 1.8, ceil: 23, ceilBlocks: 2.2 };
  assert.match(judge(clean), /^CEILING BREACHED/);
});

test('capVerdict is the one sentence, and it is silent when there is nothing to say', () => {
  assert.match(capVerdict(freedOverCap), /^LEAK OVER ITS CAP/);
  assert.equal(capVerdict({ ...freedOverCap, boundedBytes: 4262 }), null);
  assert.equal(capVerdict({ expect: 'freed', blocksPer: 0, bytesPer: 0 }), null);
});

// THE GATE'S OWN BUCKET, exercised through the gate rather than by reading its source: a captured
// log with one freed row over its cap must red the gate and name the row. This is the case that
// distinguishes a bucket counting by `kind` from a bucket counting by the declaration - the two agree
// on every row that existed before this one, and disagree here.
test('the gate counts a freed row over its cap, not only a bounded one', () => {
  const n = 10000;
  const rows = SHAPES.map((s) => {
    const base = {
      backend: 'llvm', shape: s.shape, expect: s.expect, instrument: 'exact counter',
      rowN: n, blocksPer: 0, bytesPer: 0, allocsPer: 2, exactDeltaBlocks: 0, exactDeltaBytes: 0,
    };
    // A declared-leak row has to be at or above its floor or the gate reds it as a stale
    // declaration, which would make this test pass for the wrong reason.
    if (s.expect === 'leak') { base.blocksPer = s.floorBlocks ?? 1.8; base.bytesPer = s.floor ?? 30; }
    // Every row that declares a cap needs a total, or the gate reds it as CAP NOT MEASURED.
    if (typeof s.capBytes === 'number') { base.capBytes = s.capBytes; base.atN = s.atN; base.boundedBytes = s.capBytes; base.boundedAt = s.atN; }
    if (s.kind === 'bounded') { base.boundedBytes = s.capBytes; base.boundedAt = s.atN; }
    return base;
  });
  const vecint = rows.find((r) => r.shape === 'vecint');
  vecint.boundedBytes = 4350; // over its 4,262 cap, and its rate is still 0.00

  const dir = mkdtempSync(join(tmpdir(), 'ruu-leak-gate-'));
  const log = join(dir, 'captured.json');
  writeFileSync(log, JSON.stringify({ n, threshold: 8, rows }));
  const r = spawnSync(process.execPath, [join(root, 'tools/leak-gate.mjs'), `--check-only=${log}`, '--backend=llvm', `--n=${n}`], { encoding: 'utf8' });
  rmSync(dir, { recursive: true, force: true });

  const out = `${r.stdout || ''}${r.stderr || ''}`;
  assert.equal(r.status, 1, `the gate must red a freed row over its cap; it exited ${r.status}\n${out}`);
  assert.match(out, /FAIL no row over the total it declares/, `the gate must fail its cap bucket\n${out}`);
  assert.match(out, /vecint 4350 B at n=10000 against cap 4262 B/, `the failure must name the row and its number\n${out}`);
});

// A ROW THAT DECLARES ONLY rowN IS STILL A ROW WITH AN n. The RSS witness's resolution is one page of
// swing over that n, and the gate read the table's n and the record's n and nothing else: a row
// carrying only rowN got null, null fell through the `res !== null` guard, and the row was classed
// DECIDABLE. The four bytes rows carry rowN=100,000, where 3.25 B/iteration makes "decidable" right by
// luck - the class was open and the instance was lucky. This is the class, at the size where the
// gate's own rule says the witness cannot speak: n=2,000, 162.5 B/iteration, twenty times the 8 B bar.
test('a row that declares only rowN is classed by the resolution its own n implies', () => {
  assert.equal(PAGE_SWING_BYTES, Math.round(0.31 * 1024 * 1024));
  assert.equal(rssResolution({}, { rowN: 2000 }), PAGE_SWING_BYTES / 2000);
  assert.equal(rssResolution({}, { rowN: 100000 }), PAGE_SWING_BYTES / 100000);
  // The table's n wins over the record's, because it is the row's own declaration.
  assert.equal(rssResolution({ n: 2000 }, { rowN: 100000 }), PAGE_SWING_BYTES / 2000);
  // Nothing declared is the one case with no resolution, and it stays null rather than becoming 0 -
  // which is the value that made the missing field look like a decidable row.
  assert.equal(rssResolution({}, {}), null);
  assert.equal(rssUndecidable({}, { rowN: 2000 }, 8), true);
  assert.equal(rssUndecidable({}, { rowN: 100000 }, 8), false);
});

test('the gate names a row that declares only rowN as undecidable, and does not count it', () => {
  const n = 10000;
  const rows = SHAPES.map((s) => {
    const base = {
      backend: 'llvm', shape: s.shape, expect: s.expect, instrument: 'exact counter',
      rowN: n, blocksPer: 0, bytesPer: 0, allocsPer: 2, exactDeltaBlocks: 0, exactDeltaBytes: 0,
    };
    if (s.expect === 'leak') { base.blocksPer = s.floorBlocks ?? 1.8; base.bytesPer = s.floor ?? 30; }
    if (typeof s.capBytes === 'number') { base.capBytes = s.capBytes; base.atN = s.atN; base.boundedBytes = s.capBytes; base.boundedAt = s.atN; }
    if (s.kind === 'bounded') { base.boundedBytes = s.capBytes; base.boundedAt = s.atN; }
    return base;
  });
  // `string` declares no n in the table, so its record's rowN is the only n it has - the shape a row
  // gets when it is measured at its own size. At 2,000 the witness cannot decide on it.
  const stringRow = rows.find((r) => r.shape === 'string');
  stringRow.rowN = 2000;

  const dir = mkdtempSync(join(tmpdir(), 'ruu-leak-gate-'));
  const log = join(dir, 'captured.json');
  writeFileSync(log, JSON.stringify({ n, threshold: 8, rows }));
  const r = spawnSync(process.execPath, [join(root, 'tools/leak-gate.mjs'), `--check-only=${log}`, '--backend=llvm', `--n=${n}`], { encoding: 'utf8' });
  rmSync(dir, { recursive: true, force: true });

  const out = `${r.stdout || ''}${r.stderr || ''}`;
  assert.equal(r.status, 0, `the gate must pass this tree; it exited ${r.status}\n${out}`);
  assert.match(out, /string \(n=2000, 162\.5 B\/iteration of page granularity\)/,
    `the gate must name the row that declares only rowN as one the witness cannot decide, with the resolution its own n implies\n${out}`);
});
