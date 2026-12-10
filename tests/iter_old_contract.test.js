// The two constructs COVERAGE.md listed as reachable and missing: iterators and `old()`.
//
// Iterators: docs/REFERENCE.md section 15 states the sources, adapters and consumers, and nothing
// about the iter module needs a capability, a second file or a native target. It was missing from
// the corpus for no reason except that nobody had drawn it.
//
// `old()`: section 12 says `old(expr)` stands for the value of `expr` at function entry. The
// reference's own example was the only exercise of it, and no fixture asserted its value, so a
// backend that evaluated `old(x)` as `x` would have agreed with every other backend and with
// nothing to contradict it. tests/contract/old_entry_value.ruu cannot pass under that reading: the
// postcondition compares the field after the body to its entry value plus one, so an `old()` that
// read the current value would trap. tests/contract/old_entry_value_control.ruu is that reading
// written out as the postcondition it would amount to, and it must trap - a gate nobody has seen
// refuse is not a gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compareFile, build, runInterp } from '../tools/indep/run.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'ruu-iter-old-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const lines = (f) => readFileSync(join(root, f), 'utf8').split('\n');

const ITER = 'tests/iter/iter_streams.ruu';
const OLD = 'tests/contract/old_entry_value.ruu';
const CONTROL = 'tests/contract/old_entry_value_control.ruu';

// The expected lines are the doc rules applied by hand, written down here rather than read back
// from a run: an expectation copied from the interpreter is the interpreter agreeing with itself.
const ITER_LINES = [
  '159', // range(0,10) without multiples of 3, squared, folded: 1+4+16+25+49+64 = 159
  '3',   // count_from(5).skip(2).take(3).count()
  '0',   // enumerate position 0
  '7',   // its item
  '1',   // position 1
  '8',   // its item
  '3',   // zip stops with the shorter side: range(0,3)
  '10',  // sum of range(0,5)
  '5',   // chars counts code points: h, é, l, l, o
  '5',   // find(n > 4) on range(0,10)
  '5',   // for with break at 4 and continue at 1: 0+2+3 = 5
];

const run = (file, expected) => {
  const res = compareFile(join(root, file), { root: dir, backends: ['js', 'llvm', 'wasm'], timeout: 120000, slow: 180000 }, expected, []);
  return res;
};

test('iterators agree with the reference on all four backends', () => {
  const res = run(ITER, { lines: ITER_LINES, exit: 0, trap: null, termination: { kind: 'clean' } });
  assert.deepEqual(res.findings, [], `findings: ${JSON.stringify(res.findings)}`);
});

test('old() is the entry value on all four backends', () => {
  // 6, 6, 7: the first bump returns 6 and leaves n at 6, the second returns 7. Under an `old()`
  // that read the current value the postcondition would compare 6 to 7 and trap instead.
  const res = run(OLD, { lines: ['6', '6', '7'], exit: 0, trap: null, termination: { kind: 'clean' } });
  assert.deepEqual(res.findings, [], `findings: ${JSON.stringify(res.findings)}`);
});

test('the postcondition old() feeds is one that can fail, and its message diverges', () => {
  // The same program with `old(self.n)` replaced by `self.n`: this is what a broken `old()` would
  // amount to, and it must trap. If this ever passes, the fixture above proves nothing.
  //
  // It also found a live divergence, which is why this asserts per backend instead of against one
  // message. Measured 2026-12-10, all four at prog.ruu:5:19 with code [contract]: the interpreter,
  // llvm and wasm name the method `'bump'`; js names it `'Counter::bump'`. docs/REFERENCE.md:1769
  // records the free-function form only (`postcondition failed in 'abs'`), so what a method prints
  // is not stated anywhere in the reference: the wording is UNSPECIFIED as of 2026-12-10, and js
  // disagrees with the other three. Not fixed here - reported. When js is fixed this assertion
  // changes with it; it is pinned rather than excused so the divergence cannot go quiet.
  const interp = runInterp(join(root, CONTROL), dir, 120000);
  assert.equal(interp.status, 1, 'the control must fail');
  assert.match(interp.stderr, /\[contract\] postcondition failed in 'bump'/,
    `interpreter names the method as measured: ${interp.stderr}`);
  // The name each backend gives the method, as measured: the majority form, and js's form.
  const NAME = { js: 'Counter::bump', llvm: 'bump', wasm: 'bump' };
  for (const backend of ['js', 'llvm', 'wasm']) {
    const b = build(join(root, CONTROL), backend, dir, 180000);
    assert.ok(b.ok, `${backend} build: ${b.build && b.build.stderr}`);
    assert.equal(b.run.status, 1, `${backend}: the control must fail`);
    assert.match(b.run.stderr, /prog\.ruu:5:19: runtime error \[contract\] postcondition failed in '/,
      `${backend}: same code and position as the interpreter: ${b.run.stderr}`);
    assert.match(b.run.stderr, new RegExp(`postcondition failed in '${NAME[backend]}'`),
      `${backend} names the method as measured: ${b.run.stderr}`);
  }
});
