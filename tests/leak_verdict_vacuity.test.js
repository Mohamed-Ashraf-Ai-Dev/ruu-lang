import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, allocatedSomething, ALLOCS_PER_MIN } from '../tools/leak/verdict.mjs';

// A FLAT PAIR IS NOT EVIDENCE UNLESS THE SHAPE BUILT SOMETHING.
//
// A freed row reads `zero` when its [blocks, bytes] pair is identical at n and 2n, and a fixture that
// constructs a static literal allocates nothing at all - so it reads the same zero as a shape that
// allocates and frees correctly. Main's structstring row was green on `Point { label: "hello", n: 1 }`
// for as long as it existed, and `string`/`stringarg` were green on constant-folded concatenations.
//
// The guard is the counter's allocs= line: how many times the program asked for memory. These cases
// pin the three outcomes, including the one no row can exercise - a measurement taken by an older
// counter that prints no allocs= at all. That row must not be called vacuous: "not measured" and
// "measured zero" are different answers, and reading the first as the second would fail every row in
// a stored JSON from before the field existed.
//
// The guard was seen failing before it was trusted: with `string`'s static body put back, the gate
// printed ALLOCATED NOTHING for that row while every other freed row printed zero in the same run.

const freed = (over) => ({
  expect: 'freed',
  blocksPer: 0,
  bytesPer: 0,
  exactDeltaBlocks: 0,
  exactDeltaBytes: 0,
  rowN: 10000,
  ...over,
});

test('a freed row that allocated nothing is refused, not passed', () => {
  const v = judge(freed({ allocsPer: 0 }));
  assert.match(v, /^ALLOCATED NOTHING/);
  // The message has to carry the number it failed on, or it is a claim without evidence.
  assert.match(v, /0 allocations per iteration/);
  assert.match(v, /n=10000/);
});

test('a freed row that allocated and freed correctly still reads zero', () => {
  assert.equal(judge(freed({ allocsPer: 3 })), 'zero');
  assert.equal(judge(freed({ allocsPer: ALLOCS_PER_MIN })), 'zero');
});

test('a row measured by an older counter is not measured, not zero-allocated', () => {
  // No allocs= on the LIVE line: the field is absent, which must not be read as "asked for nothing".
  assert.equal(judge(freed({})), 'zero');
  assert.equal(judge(freed({ allocsPer: null })), 'zero');
  assert.equal(allocatedSomething(freed({ allocsPer: null })), false);
});

test('a leaking freed row is still reported as a leak before the vacuity question is asked', () => {
  // The guard must not shadow the leak: a row that allocates and retains is a leak, not a vacuity.
  const v = judge(freed({ allocsPer: 4, blocksPer: 1, bytesPer: 7, exactDeltaBlocks: 10000, exactDeltaBytes: 70000 }));
  assert.match(v, /^LEAK/);
});
