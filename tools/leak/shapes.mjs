// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The shape table, in one place, because two readers need it: tools/leak-check.mjs measures
// every row here, and tools/leak-gate.mjs decides whether the measurement covers the table.
// The gate derives its expected set from this list and keeps its own MUST_HAVE presence check,
// so a row added here is expected there with no edit, and a row deleted here still reds it.
export const SHAPES = [
  { shape: 'vecint', expect: 'freed', what: 'Vec<int32> local, 8 pushes, dropped' },
  { shape: 'vecgrow', expect: 'freed', what: 'Vec<int32> grown to 64, old buffers dropped' },
  { shape: 'string', expect: 'freed', what: 'concat string compared right away' },
  // GREEN, AND THE CONTROL THAT MAKES IT TRUSTWORTHY: the row reads zero because #117 (merged as
  // 907fa595, carrying 7a4e1168 and 9342597b) frees a Vec<string>'s elements, not because the
  // element dangles. With the pushed value read back after the push the sink is 2,000 at n=500 and
  // 5,000 at n=1,000 - exactly what 4 and 5 characters x n should total - and the block count stays
  // flat at 6. A row that read zero because the string had been freed under the Vec would print the
  // same block count, so the read-back is the only thing that separates the two.
  { shape: 'vecstring', expect: 'freed', what: 'Vec<string> with one push, freed since #117 (907fa595)' },
  // DECLARED, and the number is measured on 720d8317 rather than inherited: the fixture builds its
  // label as to_string(n) + "hello", so the struct holds a real block on every call and the field's
  // characters are never released - 1.00 block / 11.00 B per iteration at n=10000. The bytes are a
  // floor and not an equality because the label grows with n; the block count does not move.
  // TWO FIXTURES SAY IT IS THE CHARACTERS AND NOT THE STRUCT: tests/leak-struct-fields/
  // struct_string_char_block.ruu measures the same defect at 4.004 B a call for a 1-4 character
  // string and 45.004 B for a 44-character one, one block either way, so the leaked block's SIZE
  // tracks the string while the struct's own block is freed. The fix is owed; this row flips to
  // 'freed' on the day it lands, and that commit moves this line with its before and after.
  // THE SLOPE OF THIS ROW, measured on this tree with the exact counter (LD_PRELOAD
  // tools/leak/mtrack_live.c), same fixture, three decades, each against a doubled n inside its own
  // decade so the slope is a slope and not a total over n:
  //   n=10,000    LIVE total=10,008    bytes=103,131     11.000 B/iteration  (label is 5 digits)
  //   n=100,000   LIVE total=100,008   bytes=1,093,133   12.000 B/iteration  (6 digits)
  //   n=1,000,000 LIVE total=1,000,008 bytes=11,893,135  13.000 B/iteration  (7 digits)
  // Blocks are exactly 1.000 per iteration at every size; the byte cost rises by exactly one byte
  // per extra digit of the label because the fixture builds `to_string(n) + "hello"` and the label
  // is one character longer. That is a property of the shape, not an arena or a doubling: within a
  // decade the slope does not move at all (10k->20k = 11.000, 100k->200k = 12.000, 1M->2M = 13.000).
  // PEAK RSS READS ABOUT 2.5x THAT, and that is the whole of the 32.01 B/iteration figure: the
  // 1M->4M RSS run reproduces here at 33,436 kB -> 127,120 kB, i.e. 31.98 B/iteration, while the
  // counter's slope over the same span is 13. RSS counts the allocator's retained heap, not the
  // outstanding blocks, so a row that quotes RSS quotes a number bigger than the leak. The exact
  // counter is the leak; RSS is the backstop. The counter SATURATES above 2M on this shape - a hand
  // run at n=4,000,000 reads load=1.000, lost_insert=1,902,859, so every number on that line is void -
  // BUT THE GATE NEVER MEASURES THIS ROW THERE: leak-check.mjs takes rowN = min(run n, row n) and this
  // row carries n: 100000, so a nightly --n=1000000 measures it at 100k against 200k, occupancy about
  // 0.05. The row that does reach the counter's table is stringarg, which is a declared leak with no n
  // of its own and therefore runs at the run's n (load 0.954 at the top of a 1M/2M pair); that is why
  // the nightly pair moved to 500k/1M in .github/workflows/ci.yml. Do not attribute the table to this
  // row: nothing here is limited by it.
  // ON MAIN THIS SHAPE ALLOCATES NOTHING PER ITERATION: LIVE total=1 bytes=288, flat at n=10,000,
  // 100,000 and 1,000,000, because main's fixture built the label from two literals and the concat
  // folded before codegen. That row was a green that proved nothing; this row only means something
  // once the fixture builds a runtime value, which is what this branch's fixture change did.
  { shape: 'structstring', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 10, declAllocs: 1, what: 'struct holding a string: the characters are never released (1.00 block / 11.00 B per iteration at n=10000, a 5-digit label; 13.00 B at n=1000000)' },
  { shape: 'closurevec', expect: 'freed', what: 'closure capturing a Vec' },
  { shape: 'movevec', expect: 'freed', what: 'move closure capturing a Vec (original and copy)' },
  { shape: 'vecvec', expect: 'freed', what: 'Vec<Vec<int32>> holding one inner Vec' },
  // RED UNTIL THE STRING-STORE DEFECT IS FIXED, and declared rather than fixed here so the gate can
  // enforce it. Measured on this tree at n=10000 and n=20000: 1.00 block / 7.00 B per iteration at
  // BOTH sizes, so it is a slope and not a total. The row was green until this commit because the
  // fixture concatenated two literals and allocated nothing; see examples/leak/leakcheck.ruu.
  { shape: 'stringarg', expect: 'leak', floorBlocks: 0.9, floor: 6, declAllocs: 1,
    what: 'a fresh concat string passed to a function' },
  { shape: 'veccallback', expect: 'freed', what: 'a Vec passed to a closure' },
  // A DECLARED LEAK HAS A KIND, because a floor on a per-iteration rate is a claim that the growth
  // is linear in iterations and nothing used to say which rows that is true of. Two kinds:
  //   shape: 'linear'  - the cost grows with the loop. The row asserts a per-iteration floor
  //                      (floorBlocks blocks, floor bytes) and may be measured at any n above the
  //                      counter's ceiling, because the rate does not depend on n.
  //   shape: 'bounded' - the cost is a one-time allocation, or grows like log n. Its per-iteration
  //                      rate FALLS as n grows, so a rate floor would be a lie told at the wrong n.
  //                      The row asserts a TOTAL bytes cap at a named n instead: capBytes at atN.
  // A row that does not say which kind it is can be asserted at the wrong n forever.
  //
  // DECLARED LEAKS. These rows are the shapes that produced every leak number this project quotes,
  // and they are red on purpose: a red line that states what is still leaking is worth more than a
  // green line that hides it. Each one flips to expect: 'freed' on the day its fix lands, and its
  // floor goes with it. A floor is never widened to make a row green - see docs/CI.md.
  //
  // The floors are MEASURED, not derived: at n=100,000 against n=200,000 each of these grows by
  // exactly one 32-byte block per iteration on 840153fd. The floor sits just under the measurement
  // so ordinary jitter cannot flake the row, and a shape that stops leaking falls through it and
  // goes red as LEAK MISSING, which is the point: a leak that disappears is a semantic change that
  // a human declares, with the commit that did it named in the reason.
  { shape: 'holders-source-first', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/holders.ruu', args: (k) => ['source-first', String(k)], what: 'a Vec<Tag> whose source string outlives the push (measured 1 block / 32 B per iteration)' },
  { shape: 'holders-copy-first', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/holders.ruu', args: (k) => ['copy-first', String(k)], what: 'the same, with the copy holder dying first (measured 1 block / 32 B per iteration)' },
  { shape: 'mixed-push', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/mixed_push.ruu', args: (k) => ['x', String(k)], what: 'a mixed holder shape (measured 1 block / 32 B per iteration)' },
  { shape: 'copy-count-shared', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/copy_count.ruu', args: (k) => ['shared', String(k), '1'], what: 'a shared holder counted per read (measured 1 block / 32 B per iteration)' },
  // rebind_push leaks at TWICE the slope of the others, 2 blocks and 64 B per iteration, and that is
  // the expected signature rather than an anomaly: it is the shape that rebinds the source after the
  // push, so it touches two payloads per iteration.
  { shape: 'rebind-push', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 1.8, floor: 60, src: 'examples/leak/rebind_push.ruu', args: (k) => [String(k)], what: 'a holder that rebinds the source after the push (measured 2 blocks / 64 B per iteration)' },
  // A FREED MODE INSIDE A LEAKING FIXTURE, kept on purpose: holders.ruu's literal mode hands the Vec
  // a literal, so nothing is retained and the pair is identical at n and 2n. It is the proof that
  // pair equality is the right assertion: a shape that retains nothing gives the same pair twice.
  { shape: 'holders-literal', expect: 'freed', src: 'examples/leak/holders.ruu', args: (k) => ['literal', String(k)], what: 'the same fixture with a literal source: retains nothing, identical pair at n and 2n' },
];
