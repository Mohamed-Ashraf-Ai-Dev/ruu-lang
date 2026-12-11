// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The shape table, in one place, because two readers need it: tools/leak-check.mjs measures
// every row here, and tools/leak-gate.mjs decides whether the measurement covers the table.
// The gate derives its expected set from this list and keeps its own MUST_HAVE presence check,
// so a row added here is expected there with no edit, and a row deleted here still reds it.
export const SHAPES = [
  { shape: 'vecint', expect: 'freed', what: 'Vec<int32> local, 8 pushes, dropped' },
  { shape: 'vecgrow', expect: 'freed', what: 'Vec<int32> grown to 64, old buffers dropped' },
  { shape: 'string', expect: 'freed', what: 'concat string compared right away' },
  { shape: 'vecstring', expect: 'freed', what: 'Vec<string> with one push' },
  { shape: 'structstring', expect: 'freed', what: 'struct holding a string' },
  { shape: 'closurevec', expect: 'freed', what: 'closure capturing a Vec' },
  { shape: 'movevec', expect: 'freed', what: 'move closure capturing a Vec (original and copy)' },
  { shape: 'vecvec', expect: 'freed', what: 'Vec<Vec<int32>> holding one inner Vec' },
  { shape: 'stringarg', expect: 'freed', what: 'a fresh concat string passed to a function' },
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

  // THE COPY CLONE AND THE CALLEE-LOCAL STRING. Three rows measured on 345a5ccc with both counters.
  // Each is linear, each is invisible to one of the two readers, and none of them is a
  // call-position defect, so no fix at a call site can reach any of them.
  //
  //   row                     exact counter (this table)        site counter (RUU_SITE_INSTR)
  //   copy-struct-owned-vec   3 blocks / 64 B per iteration      2 aggregate blocks per iteration
  //   copy-nested-owned-vec   4 blocks / 72 B per iteration      3 aggregate blocks per iteration
  //   callee-local-string     1 block  /  7 B per iteration      0, flat
  //
  // TWO COUNTERS, TWO CLASSES, ONE PROGRAM. The shim counts what goes through malloc; the site
  // counter counts the aggregate blocks that never do. "3 blocks" here and "2 blocks" from the
  // sites are the same program measured twice, not a disagreement, and a number quoted without its
  // class is not quotable. The string row is the case where the site counter sees nothing at all.
  //
  // n is 100,000 for all three: the block counter's load factor is 0.14 to 0.38 across the pair at
  // that n, and above about half load it inflates the live count. The rates were checked at 2,000,
  // 4,000, 100,000, 200,000 and 400,000 and do not move.
  { shape: 'copy-struct-owned-vec', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 2.7, floor: 60, tracks: 'TBD', src: 'examples/leak/copy_struct_owned_vec.ruu', args: (k) => [String(k)], what: 'a record copied out of a Vec with an owned Vec<int32> field, no call and no string in the shape (measured 3 blocks / 64 B per iteration; the copy clone, owner to be named by the compiler lane)' },
  { shape: 'copy-nested-owned-vec', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 3.6, floor: 68, tracks: 'TBD', src: 'examples/leak/copy_nested_owned_vec.ruu', args: (k) => [String(k)], what: 'the same copy with the owned field one level down inside another struct (measured 4 blocks / 72 B per iteration; one more struct level, not a deeper defect, owner to be named by the compiler lane)' },
  { shape: 'callee-local-string', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 5, tracks: 'todo-01M9DP329TSR47774KTHMEH8XF', src: 'examples/leak/callee_local_string.ruu', args: (k) => [String(k)], what: 'a string local built and reassigned inside a callee, payload fixed at six digits (measured 1 block / 7 B per iteration; the site counter reads 0, so this is the class only the malloc counter can see)' },
];
