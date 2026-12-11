// The two constructs the corpus listed as reachable and missing: iterators and `old()`.
//
// Iterators: docs/REFERENCE.md section 15 states the sources, adapters and consumers, and nothing
// about the iter module needs a capability, a second file or a native target.
//
// `old()`: section 12 says `old(expr)` stands for the value of `expr` at function entry. The
// reference's own example was the only exercise of it and no fixture asserted its value, so a
// backend that evaluated `old(x)` as `x` would have agreed with every other backend and with nothing
// to contradict it. tests/contract/old_entry_value.ruu cannot pass under that reading: the
// postcondition compares the field after the body to its entry value plus one. The control fixture is
// that reading written out as the postcondition it would amount to, and it must trap - a gate nobody
// has seen refuse is not a gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { interp, built, tmp, clean } from './_fourway.js';

const dir = tmp();
test.after(() => clean(dir));

const ITER = join(import.meta.dirname, 'iter/iter_streams.ruu');
const OLD = join(import.meta.dirname, 'contract/old_entry_value.ruu');
const CONTROL = join(import.meta.dirname, 'contract/old_entry_value_control.ruu');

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
].join('\n') + '\n';

const firstLine = (r) => (r.err ?? '').trim().split('\n')[0];

const agrees = (file, expected) => {
  const i = interp(file);
  assert.equal(i.status, 0, `interpreter: ${firstLine(i)}`);
  assert.equal(i.out, expected, 'the interpreter prints what the rules say');
  for (const backend of ['js', 'llvm', 'wasm']) {
    const b = built(file, backend, dir);
    assert.ok(!b.buildFailed, `${backend} build: ${firstLine(b)}`);
    assert.equal(b.out, expected, `${backend} agrees with the rules`);
    assert.equal(b.status, 0, `${backend} exited ${b.status}: ${firstLine(b)}`);
  }
};

test('iterators print what section 15 says, on all four backends', () => {
  agrees(ITER, ITER_LINES);
});

test('old() is the entry value, on all four backends', () => {
  // 6, 6, 7: the first bump returns 6 and leaves n at 6, the second returns 7. Under an `old()` that
  // read the current value the postcondition would compare 6 to 7 and trap instead.
  agrees(OLD, '6\n6\n7\n');
});

test('the postcondition old() feeds is one that can fail', () => {
  // The same program with `old(self.n)` replaced by `self.n`: what a broken `old()` would amount to,
  // and it must trap. If this ever passes, the fixture above proves nothing.
  //
  // It also found a live divergence, and this assertion is where it was first seen: the interpreter,
  // llvm and wasm named the method `'bump'` while js named it `'Counter::bump'`, all four at the same
  // position with code [contract]. The qualified name is the right one, and the other three moved to
  // match js - so the assertion below changed with the fix rather than being deleted, which is the
  // point of pinning a divergence instead of excusing it. docs/REFERENCE.md:1769 records the
  // free-function form only.
  const i = interp(CONTROL);
  assert.equal(i.status, 1, 'the control must fail');
  assert.match(i.err, /\[contract\] postcondition failed in 'Counter::bump'/,
    `interpreter names the method as the other three do: ${firstLine(i)}`);
  const at = firstLine(i).match(/^(\S+\.ruu):(\d+:\d+):/);
  assert.ok(at, `the interpreter locates the trap: ${firstLine(i)}`);

  for (const backend of ['js', 'llvm', 'wasm']) {
    const b = built(CONTROL, backend, dir);
    assert.ok(!b.buildFailed, `${backend} build: ${firstLine(b)}`);
    assert.equal(b.status, 1, `${backend}: the control must fail`);
    assert.match(firstLine(b), new RegExp(`${at[1]}:${at[2]}: runtime error \\[contract\\]`),
      `${backend}: same position and code as the interpreter: ${firstLine(b)}`);
    assert.match(firstLine(b), /postcondition failed in 'Counter::bump'/,
      `${backend} names the method as the interpreter does: ${firstLine(b)}`);
  }
});
