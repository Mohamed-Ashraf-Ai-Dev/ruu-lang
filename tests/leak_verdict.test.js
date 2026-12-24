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
import { judge, capVerdict } from '../tools/leak/verdict.mjs';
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
