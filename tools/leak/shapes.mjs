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
 // A CONTAINER BUILT FROM AN ARRAY LITERAL. Vec::from allocates a block per element, so the elements
 // and the fields they own are the binding's to free - and were not: 1 block per element per
 // iteration with nothing owned in the shape at all, 3 blocks / 64 B with an owned Vec field. The
 // free is the element walk push already had, reaching one more initializer shape.
 { shape: 'from-owned-vec', expect: 'freed', src: 'examples/leak/copy_struct_owned_vec.ruu', args: (k) => [String(k)], what: 'a Vec::from of struct literals: the container frees the element blocks it allocated and the fields they own (was 3 blocks / 64 B per iteration before the element walk reached this initializer)' },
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
