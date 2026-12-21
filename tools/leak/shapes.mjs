// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The shape table, in one place, because two readers need it: tools/leak-check.mjs measures
// every row here, and tools/leak-gate.mjs decides whether the measurement covers the table.
// The gate derives its expected set from this list and keeps its own MUST_HAVE presence check,
// so a row added here is expected there with no edit, and a row deleted here still reds it.
// THE SIZE THE CEILINGS BELOW ARE PINNED AT, as a value rather than a sentence. Every ceiling in
// this file is a measurement taken at the size the gate runs, plus one quantum of that measurement
// (one block, or one byte, over the whole run). It has to be a value, because the comment that said
// "the rate does not depend on n" is how these ceilings came to be pinned at n=20,000 and to red the
// gate on fifteen rows: a fixture that builds a string from the loop index costs one more byte per
// iteration for each extra digit, so ownership-interaction reads 20.00 B at n=20,000 and 21.00 B at
// n=100,000 on the same tree. tests/leak_ceiling_pin.test.js reads --n out of .github/workflows/
// ci.yml and fails if the two disagree, and it fails on any row whose own n is below this one and
// does not declare `pinN` - because that row's quantum was taken at a smaller size than it runs at.
export const CEILING_PIN_N = 100000;
// The size a row actually runs at, and the rule is the gate's own (leak-check.mjs:221): a row that
// declares `n` runs at exactly that n, a row that declares `capN` runs at min(the gate's n, capN),
// and a row that declares neither runs at the gate's n. `n` and `capN` are different words because
// they are different things - one is the size, the other is a ceiling on it - and the five rows that
// used to say `n: 200000` while running at 100,000 said the first when they meant the second.
// THE CAP'S REASON, MEASURED RATHER THAN INHERITED. The counter's table is CAP = 1<<21 slots
// (tools/leak/mtrack_live.c:7) and its probe budget is 4096, so a cap exists to keep a row's live
// block count clear of a table that is FULL - not to keep probe chains short. Measured on this tree
// with the instrument itself: rebind-push (2 blocks an iteration) reports lost_insert=0
// lost_chain=0 at n=1,000,000 (2,000,007 blocks, load 0.954) and saturates at n=1,200,000 (load
// 1.000, 454,286 inserts dropped); holders source-first (1 block an iteration) is clean at
// n=2,000,000 (load 0.954) and saturates at n=2,500,000. So the cliff is the table filling, at load
// 1.000, and 200,000 - load 0.191 on the heaviest of the capped rows - sits five times under it.
// The headroom is kept deliberately: a cap that BINDS is a red (leak-check refuses the row), so the
// cost of headroom is a smaller run, while the cost of tightness is a row that stops measuring at
// the size the gate names.
// AND A CAP IS STATED AS A FRACTION OF THE FILL POINT, NOT AS A SIZE: 0.191 is how much room is left
// and 200,000 is not, so `capLoad` is the field a reader needs and the size follows from it.
// AND A CAP CARRIES ITS REASON IN THE ROW, from a closed set, with `counter-capacity` carrying the
// load a test recomputes from the row's own block rate against that CAP: a label alone is a comment
// with a type, and a label plus the arithmetic is a reason.
export const runSize = (row) => row.n ?? Math.min(CEILING_PIN_N, row.capN ?? CEILING_PIN_N);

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
  //                      (floorBlocks blocks, floor bytes). THE RATE IS NOT ALWAYS INDEPENDENT OF n:
  //                      a fixture that builds a string from the loop index costs one byte more per
  //                      iteration for each extra digit, so ownership-interaction reads 20.00 B at
  //                      n=20,000 and 21.00 B at n=100,000 on the same tree. A CEILING IS THEREFORE
  //                      PINNED AT THE SIZE THE GATE RUNS (--n=100000, ci.yml:2424) AND RE-PINNED IN
  //                      THE SAME COMMIT THAT CHANGES THAT SIZE - a ceiling taken at any other n is a
  //                      ceiling that reds the gate it was meant to protect.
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
  { shape: 'holders-source-first', ceilBlocks: 1 + 1 / CEILING_PIN_N, ceil: 32 + 1 / CEILING_PIN_N,  kind: 'linear', capN: 200000, capReason: 'counter-capacity', capLoad: 0.095, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/holders.ruu', args: (k) => ['source-first', String(k)], what: 'a Vec<Tag> whose source string outlives the push. REFUSED BY THE ELEMENT-FIELDS PROOF ON field-is-not-a-fresh-string (the pushed field is a StringLit) and local-mentioned-elsewhere (the local is mentioned three times, not once at the push) - measured 1 block / 32 B per iteration)' },
  { shape: 'holders-copy-first', ceilBlocks: 1 + 1 / CEILING_PIN_N, ceil: 32 + 1 / CEILING_PIN_N,  kind: 'linear', capN: 200000, capReason: 'counter-capacity', capLoad: 0.095, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/holders.ruu', args: (k) => ['copy-first', String(k)], what: 'the same, with the copy holder dying first. REFUSED BY THE ELEMENT-FIELDS PROOF ON field-is-not-a-fresh-string (the pushed field is a StringLit) and local-mentioned-elsewhere - measured 1 block / 32 B per iteration)' },
  { shape: 'mixed-push', ceilBlocks: 1 + 1 / CEILING_PIN_N, ceil: 32 + 1 / CEILING_PIN_N,  kind: 'linear', capN: 200000, capReason: 'counter-capacity', capLoad: 0.095, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/mixed_push.ruu', args: (k) => ['x', String(k)], what: 'a mixed holder shape. REFUSED BY THE ELEMENT-FIELDS PROOF ON field-is-not-a-fresh-string: the pushed field is a StringLit, which is static bytes and freeing it would be a crash rather than a leak fixed (measured 1 block / 32 B per iteration)' },
  { shape: 'copy-count-shared', ceilBlocks: 1 + 1 / CEILING_PIN_N, ceil: 32 + 1 / CEILING_PIN_N,  kind: 'linear', capN: 200000, capReason: 'counter-capacity', capLoad: 0.095, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/copy_count.ruu', args: (k) => ['shared', String(k), '1'], what: 'a shared holder counted per read. REFUSED BY THE ELEMENT-FIELDS PROOF ON local-mentioned-elsewhere (the local is mentioned twice, not once at the push) and local-not-built-here (the inner Vec holds a local this body did not build) - measured 1 block / 32 B per iteration)' },
  // rebind_push leaks at TWICE the slope of the others, 2 blocks and 64 B per iteration, and that is
  // the expected signature rather than an anomaly: it is the shape that rebinds the source after the
  // push, so it touches two payloads per iteration.
  { shape: 'rebind-push', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 64 + 1 / CEILING_PIN_N,  kind: 'linear', capN: 200000, capReason: 'counter-capacity', capLoad: 0.191, expect: 'leak', floorBlocks: 1.8, floor: 60, src: 'examples/leak/rebind_push.ruu', args: (k) => [String(k)], what: 'a holder that rebinds the source after the push (measured 2 blocks / 64 B per iteration)' },
  // A FREED MODE INSIDE A LEAKING FIXTURE, kept on purpose: holders.ruu's literal mode hands the Vec
  // a literal, so nothing is retained and the pair is identical at n and 2n. It is the proof that
  // pair equality is the right assertion: a shape that retains nothing gives the same pair twice.
  // THE FRESH-NATIVE RESULT BLOCK, and the row that says what is still open. Four natives build a new
  // Result block on every return path; compiler/backend/fresh-result-natives.mjs is the table that
  // marks them fresh so the match at the call site frees the block. Before it, all four leaked 1 to 2
  // blocks an iteration; after it, the two that answer an int64 read zero and the two that answer a
  // STRING keep the string's bytes, which is a DIFFERENT allocation this table does not cover. The two
  // residuals are declared leaks with the attribution in the row, so the improvement is pinned and the
  // remaining shape has a number rather than a footnote.
  { shape: 'result-rand-int-in', expect: 'freed', src: 'examples/leak/resultprobe.ruu', args: (k) => ['rand-int-in', String(k)], what: 'rand::int_in matched at the call site: the Result block is freed, nothing retained (was 1 block / 16 B per iteration)' },
  { shape: 'result-rand-pick', expect: 'freed', src: 'examples/leak/resultprobe.ruu', args: (k) => ['rand-pick', String(k)], what: 'rand::pick matched at the call site: the Result block is freed, nothing retained (was 1 block / 16 B per iteration)' },
  { shape: 'result-bound-match', pinN: 2000, ceilBlocks: 3 + 1 / 2000, ceil: 39 + 1 / 2000,  kind: 'linear', n: 2000, expect: 'leak', floorBlocks: 2.7, floor: 35, src: 'examples/leak/resultprobe.ruu', args: (k) => ['bound-match', String(k)], what: 'the Result is BOUND TO A LOCAL and then matched, so the scrutinee is a Path and not a call: nothing marks the block, nothing frees it, and it costs 3.00 blocks / 39.00 B a call (609/12,048 at n=200, 1,209/19,848 at n=400, values correct at acc=6n under MALLOC_CHECK_=3 MALLOC_PERTURB_=165). Registered as a DECLARED LEAK, not fixed: the fix is widening isFreshResultCall to a shape it was never written for, which main ruled out of the field-read chain. It carries a ceiling so a regression that doubles it is red, and a floor so the day it is fixed this row must move with its reason. THIS ROW CANNOT DEMONSTRATE A FREE-REMOVAL MUTATION: its retention comes from a path that emits no free at all, which is what makes it a leak, so removing every emitted release cannot move its number (measured: dropping every release in FnGen.ins left it at its declared value while 31 of the 33 declared rows moved). ITS BINDING RESTS ON GROWTH ALONE - any added allocation puts blocksPer above measured plus one quantum - and that is the half a reader should check it against.' },
  { shape: 'result-str-insert', ceilBlocks: 1 + 1 / CEILING_PIN_N, ceil: 7 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 6, src: 'examples/leak/resultprobe.ruu', args: (k) => ['str-insert', String(k)], what: 'string::insert matched at the call site: the RESULT block is freed; the returned string bytes are a separate allocation the freshness table does not cover (measured 1 block / 7 B per iteration, was 2 / 23)' },
  { shape: 'result-str-remove', ceilBlocks: 1 + 1 / CEILING_PIN_N, ceil: 4 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 3, src: 'examples/leak/resultprobe.ruu', args: (k) => ['str-remove', String(k)], what: 'string::remove matched at the call site: the RESULT block is freed; the returned string bytes are a separate allocation the freshness table does not cover (measured 1 block / 4 B per iteration, was 2 / 20)' },
  { shape: 'holders-literal', expect: 'freed', src: 'examples/leak/holders.ruu', args: (k) => ['literal', String(k)], what: 'the same fixture with a literal source: retains nothing, identical pair at n and 2n. The element-fields walk must NOT free this one - the field holds a literal, and the proof refuses it on field-is-not-a-fresh-string' },

  // ONE MECHANISM PER ROW: the struct's owned Vec field, the element clone, and the callee-local
  // string. The first two came in as two rows measured on whole programs; they are six here because
  // a row that needs two fixes to close reads as failed after the first one lands, which is the same
  // defect as a row declared against an owner that does not reach it.
  //
  // THE DECOMPOSITION, seven blocks across the two original programs, each block isolated by its own
  // fixture and re-measured here at n=100,000 against 200,000 under the exact counter:
  //
  //   4 of 7  the struct's owned Vec<int32> field: its header and its payload, neither freed.
  //           field-vec-three isolates it with no container and no copy, 2 blocks / 48 B, and
  //           field-vec-empty-control, the same struct with an EMPTY field, is flat at 0.00, so both
  //           blocks come from the field having elements. The nested fixture costs the same 2 / 48,
  //           so the walk seeing through a struct level does not change the field's price.
  //           OWNER todo-01M96DVY40AT647V5DQTCXNA4P.
  //
  //   3 of 7  the element clone: a struct value stored into a Vec is cloned and the clone is never
  //           freed, one block per element and one more per nesting level. element-clone-two is
  //           2 blocks / 32 B for two elements, element-clone-big is 1 block / 24 B for a 24-byte
  //           element, element-clone-nested is 2 blocks / 32 B where the same size un-nested is one
  //           block / 24 B. The IR names it: ruuh_dclone_struct at the element store.
  //           OWNER todo-01M9HZGKE53H5HM8FQYCCVPNX4, whose item is wider than the `let p2 = p1`
  //           fixture that opened it.
  //
  //   THE COPY IS NOT IN ANY OF THESE. Both original programs were re-run with the copy removed and
  //   the numbers are byte-identical (300,007 blocks / 6,404,230 B at n=100,000 either way for the
  //   flat one), so the copy contributes zero and a row named for it would be closed by a fix that
  //   changes nothing measurable. It is recorded as checked and ruled out, not as a mechanism.
  //
  //   THE INTEGRATION ROWS keep the two original programs, one per nesting level, so the composition
  //   is measured as well as its parts. They name BOTH owners and are not the rows a fix is credited
  //   against: they close when both mechanisms do.
  //
  // TWO COUNTERS, TWO CLASSES, ONE PROGRAM. The shim counts what goes through malloc; the site
  // counter counts the aggregate blocks that never do. On the integration programs the shim reads 3
  // and 4 blocks and the sites read 2 and 3 aggregate blocks: the same program measured twice, not a
  // disagreement, and a number quoted without its class is not quotable.
  //
  // n is 100,000 on every row: the block counter's load factor is at most 0.38 across the pair at
  // that n, and above about half load it inflates the live count. The rates were checked at 2,000,
  // 4,000, 100,000, 200,000 and 400,000 and do not move.
  { shape: 'field-vec-three', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 48 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 46, tracks: 'todo-01M96DVY40AT647V5DQTCXNA4P', src: 'examples/leak/field_vec_three.ruu', args: (k) => [String(k)], what: 'the struct owned Vec<int32> field with three elements, no container and no copy: header and payload never freed (measured 2 blocks / 48 B per iteration; the empty-field control is flat at 0.00)' },
  { shape: 'field-vec-three-nested', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 48 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 46, tracks: 'todo-01M96DVY40AT647V5DQTCXNA4P', src: 'examples/leak/field_vec_three_nested.ruu', args: (k) => [String(k)], what: 'the same field one struct level down, still no container and no copy (measured 2 blocks / 48 B per iteration, the same price as flat)' },
  { shape: 'element-clone-two', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 32 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 30, tracks: 'todo-01M9HZGKE53H5HM8FQYCCVPNX4', src: 'examples/leak/element_clone_two.ruu', args: (k) => [String(k)], what: 'a struct value stored into a Vec is cloned and the clone is never freed: two elements, one block / 16 B each (measured 2 blocks / 32 B per iteration; the 24-byte element fixture reads 24 B, so the block is sizeof(element))' },
  { shape: 'element-clone-nested', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 32 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 30, tracks: 'todo-01M9HZGKE53H5HM8FQYCCVPNX4', src: 'examples/leak/element_clone_nested.ruu', args: (k) => [String(k)], what: 'the same clone with the element one level deep: one more block per nesting level (measured 2 blocks / 32 B where the same size un-nested is one block / 24 B)' },
  { shape: 'struct-vec-field-integration-flat', ceilBlocks: 3 + 1 / CEILING_PIN_N, ceil: 64 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 2.7, floor: 60, tracks: 'todo-01M96DVY40AT647V5DQTCXNA4P + todo-01M9HZGKE53H5HM8FQYCCVPNX4', src: 'examples/leak/owned_vec_field_flat.ruu', args: (k) => [String(k)], what: 'INTEGRATION, both mechanisms in one program: field 2 blocks / 48 B plus the container element clone 1 block / 16 B (measured 3 blocks / 64 B per iteration). Closes when both owners have landed, not before' },
  { shape: 'struct-vec-field-integration-nested', ceilBlocks: 4 + 1 / CEILING_PIN_N, ceil: 72 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 3.6, floor: 68, tracks: 'todo-01M96DVY40AT647V5DQTCXNA4P + todo-01M9HZGKE53H5HM8FQYCCVPNX4', src: 'examples/leak/owned_vec_field_nested.ruu', args: (k) => [String(k)], what: 'INTEGRATION, both mechanisms one level down: field 2 blocks / 48 B plus the nested element clone 2 blocks / 24 B (measured 4 blocks / 72 B per iteration). Closes when both owners have landed, not before' },
  // THE INTERACTION ROWS, three of them, because two would have pinned the wrong cause. Measured
  // 2026-12-12 on this tree with the exact counter, n=100000 against 200000: the shape alone reads
  // 2.00 blocks / 21.0 B a call, the same shape with a neighbour branch that builds and compares a
  // second string reads the same 2.00 / 21.0, and the same neighbour branch RETURNING instead of
  // falling through reads 3.00 / 29.0. So a neighbour does not move a shape's number and a return
  // path does. The middle row is the control that says the third row's cause is the edge and not the
  // extra code; without it, "with a neighbour" would have been recorded as the cause and pinned.
  // OWNER: todo-01M9MWKV09E4R3JGYZKMCZCC8H, the todo that asked for this fixture and was corrected by it.
  { shape: 'ownership-interaction-alone', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 21 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 19, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['alone', String(k)], what: 'the escaping store with the function to itself: caller builds the string, a callee stores it in a struct, the caller reads the stored bytes (measured 2.00 blocks / 21.0 B per iteration)' },
  { shape: 'ownership-interaction-neighbour', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 21 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 19, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['with-neighbour', String(k)], what: 'THE CONTROL: the same shape plus a branch that builds and compares a second string and falls through. Reads the same 2.00 / 21.0 as the row above, so a neighbour by itself does not move the number and the row below is not explained by one' },
  { shape: 'ownership-interaction-early-return', ceilBlocks: 3 + 1 / CEILING_PIN_N, ceil: 29 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 2.7, floor: 27, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['early-return', String(k)], what: 'THE FINDING: the same branch as the row above, identical in what it builds and compares, except that it RETURNS instead of falling through to the tail: 3.00 blocks / 29.0 B against 2.00 / 21.0. One control-flow edge, one extra block a call, and no per-shape fixture can see it' },
  // THE OTHER THREE EDGES, one row each, measured 2026-12-12 on main 425564d9 with the exact counter,
  // n=100000 against 200000. The question was whether the same ownership decision is dropped at every
  // edge a function can leave through. It is dropped at three of the four and not at the fourth:
  //   return edge     3.00 blocks / 29.0 B   (the row above)
  //   break edge      3.00 blocks / 34.0 B
  //   continue edge   3.00 blocks / 34.0 B
  //   loop exit       2.00 blocks / 21.0 B   <- the control: a loop that ends by its condition does not
  //                                             move the number, so it is the EDGE and not the loop
  // break and continue cost 34.0 B where the return edge costs 29.0, so they are not the same block:
  // same count, different size. Nothing is fixed here; these rows record what is.
  // OWNER: todo-01M9MWKV09E4R3JGYZKMCZCC8H, with the return row above.
  { shape: 'ownership-interaction-break-edge', ceilBlocks: 3 + 1 / CEILING_PIN_N, ceil: 34 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 2.7, floor: 31, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['break-edge', String(k)], what: 'the escaping store in a function whose loop is left by `break`: 3.00 blocks / 34.0 B per iteration against 2.00 / 21.0 for the same shape with a loop that ends by its condition' },
  { shape: 'ownership-interaction-continue-edge', ceilBlocks: 3 + 1 / CEILING_PIN_N, ceil: 34 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 2.7, floor: 31, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['continue-edge', String(k)], what: 'the same shape in a function whose loop body is left early by `continue`: 3.00 blocks / 34.0 B per iteration, the same count and size as the break edge' },
  { shape: 'ownership-interaction-loop-exit', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 21 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 19, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['loop-exit', String(k)], what: 'THE CONTROL for the two rows above: the same shape in a function with a loop that ends by its own condition, no break and no continue. Reads 2.00 blocks / 21.0 B, the same as the shape with no loop at all, so the extra block belongs to the edge and not to having a loop' },
  // ONE LAYER OUT: a match arm that returns, a return from inside a nested block, and `?`. Measured
  // 2026-12-12 on main 425564d9, exact counter, llvm, n=100000 against 200000, same shape each time:
  //   alone            2.00 blocks / 21.0 B
  //   match-return     2.50 blocks / 25.0 B   the returning arm is taken on half the iterations, so
  //                                           the edge costs half of the return edge's +1 block
  //   nested-return    2.00 blocks / 21.0 B   a return from inside a nested block costs NOTHING,
  //                                           where the same return at function level costs a block
  //   question         4.00 blocks / 53.0 B
  //   question-control 5.00 blocks / 69.0 B   the same Result built and unwrapped by hand, no `?`:
  //                                           the `?` version is CHEAPER than its control, so the
  //                                           edge adds nothing and the Result machinery is the cost
  // The control row is why the `?` row can be read at all: a Result allocates by construction, and
  // without it the 4.00 would have been recorded as the edge's price.
  // OWNER: todo-01M9NG07W22H7RWGSEJ8SCX5VX, which carries the function-level return against the edges.
  { shape: 'ownership-edge-match-return', ceilBlocks: 2.5 + 1 / CEILING_PIN_N, ceil: 25 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 2.25, floor: 22, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['match-return', String(k)], what: 'the escaping store in a function with a match whose arm returns: 2.50 blocks / 25.0 B per iteration. THE CONTROL BELOW SAYS THIS IS THE MATCH AND NOT THE RETURN: the same match with no arm returning reads the same 2.50 / 25.0, so the figure belongs to the match and the returning arm costs nothing here' },
  { shape: 'ownership-edge-nested-return', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 21 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 19, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['nested-return', String(k)], what: 'THE SURPRISE: a return written inside a nested block expression reads 2.00 blocks / 21.0 B, the same as no edge at all, while the same return at the function\'s own level reads 3.00 / 29.0. The edge that costs is the function-level return, not a return anywhere' },
  { shape: 'ownership-edge-question', ceilBlocks: 4 + 1 / CEILING_PIN_N, ceil: 53 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 3.6, floor: 47, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['question', String(k)], what: 'the same shape in a function that propagates with `?`: 4.00 blocks / 53.0 B per iteration. Read it against the control row below, not against `alone`: a Result allocates by construction' },
  { shape: 'ownership-edge-question-control', ceilBlocks: 5 + 1 / CEILING_PIN_N, ceil: 69 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 4.5, floor: 62, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['question-control', String(k)], what: 'THE CONTROL for the `?` row: the same Result built and unwrapped by hand with a match, no `?` anywhere in the function. Reads 5.00 blocks / 69.0 B, MORE than the `?` version, so the `?` edge adds nothing and the extra blocks are the Result' },
  // THE SURVEY, and it converged. Every construct below is the same escaping store with one construct
  // added, measured 2026-12-12 on main 425564d9, exact counter, llvm, n=100000 against 200000:
  //   2.00 blocks / 21.0 B - no cost: alone, with-neighbour, loop-exit, nested-return,
  //                          nested-block-yield, if-else
  //   2.50 / 25.0          - a `match` in the function, whether or not an arm returns
  //   3.00 / 29.0          - a return at the function's own level
  //   3.00 / 34.0          - break, continue, a return from inside a closure, a break inside a
  //                          nested block
  //   4.00 / 53.0 and 5.00 / 69.0 - the `?` pair, where the Result is the cost and the `?` is not
  // Two classes cost a block and they cost DIFFERENT sizes (29.0 against 34.0), so they are not one
  // mechanism with one payload. The six constructs at 2.00 are what bound the defect: a conditional, a
  // loop that ends on its own, a nested block, and a nested return are all free, so the cost is not
  // "control flow" and not "a return anywhere".
  { shape: 'ownership-edge-match-fallthrough', ceilBlocks: 2.5 + 1 / CEILING_PIN_N, ceil: 25 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 2.25, floor: 22, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['match-fallthrough', String(k)], what: 'THE CONTROL THAT CORRECTED THE ROW ABOVE: the same match with no arm returning reads 2.50 blocks / 25.0 B, the same as the match whose arm returns, so the 2.50 belongs to the match and the returning arm costs nothing here' },
  { shape: 'ownership-edge-if-else', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 21 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 19, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['if-else', String(k)], what: 'NEGATIVE: a plain if/else with both branches falling through reads 2.00 blocks / 21.0 B, the same as no control flow at all' },
  { shape: 'ownership-edge-nested-block-yield', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 21 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 19, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['nested-block-yield', String(k)], what: 'NEGATIVE, and the control for the nested-return row: the same nested block yielding a value instead of returning reads 2.00 / 21.0, so the nested block itself costs nothing either way' },
  { shape: 'ownership-edge-closure-return', ceilBlocks: 3 + 1 / CEILING_PIN_N, ceil: 34 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 2.7, floor: 31, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['closure-return', String(k)], what: 'a return from inside a closure: 3.00 blocks / 34.0 B per iteration, the same count AND size as the break and continue edges and a different size from the function-level return' },
  { shape: 'ownership-edge-loop-break-nested', ceilBlocks: 3 + 1 / CEILING_PIN_N, ceil: 34 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 2.7, floor: 31, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['loop-break-nested', String(k)], what: 'a break out of a loop that sits inside a nested block: 3.00 blocks / 34.0 B, the same as the break edge at the function\'s own level, so nesting does not change the break class' },
  { shape: 'callee-local-string', ceilBlocks: 1 + 1 / CEILING_PIN_N, ceil: 7 + 1 / CEILING_PIN_N,  kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 5, tracks: 'todo-01M9DP329TSR47774KTHMEH8XF + todo-01M9DKM5RQN10T52TCQ9BRT9VG', src: 'examples/leak/callee_local_string.ruu', args: (k) => [String(k)], what: 'TWO CAUSES IN ONE SHAPE, so two owners and three commits. The callee builds a string local and REASSIGNS it (`var s: string = "x"; s = to_string(100000 + (i % 900000)); return string::byte_len(s)`), then reads it through byte_len. It goes flat only when all three land: #139 (the return veto) and the byte_len whitelist (the reader) are the string item todo-01M9DP329TSR47774KTHMEH8XF, and #88 fix/string-reassign-free 63f2d9a3 (the reassignment into an existing local) is todo-01M9DKM5RQN10T52TCQ9BRT9VG. Measured by the compiler lane: assignment + byte_len reads 1 block / 5 B a call before AND after the whitelist fix, and assignment + len the same, so the residual here is the assignment and not the reader. Measured here: 1 block / 7 B per iteration, payload fixed at six digits; the site counter reads 0, so this is the class only the malloc counter can see. Declared against one item it would read as a failed fix twice. THIS ROW CANNOT DEMONSTRATE A FREE-REMOVAL MUTATION: its retention comes from a path that emits no free at all, which is what makes it a leak, so removing every emitted release cannot move its number (measured: dropping every release in FnGen.ins left it at its declared value while 31 of the 33 declared rows moved). ITS BINDING RESTS ON GROWTH ALONE - any added allocation puts blocksPer above measured plus one quantum - and that is the half a reader should check it against.' },
  // THE THREE RED SHAPES FROM THE TWELVE-BEHAVIOUR CORPUS, registered the day their fixtures landed in
  // examples/leak/ (b7025997). They were red on main with no fixture on main at all, so the suites that
  // name them passed while the behaviour was red. Floors are the MEASURED rate from the exact counter at
  // n=2000 against n=4000 on 4f6e0a24, with the floor just under it so jitter cannot flake the row.
  { shape: 'tuple-call-strings', expect: 'freed', tracks: 'todo-01M9J0E753N5RQG21E44D5J8ZW', src: 'examples/leak/tuple_call_strings.ruu', args: (k) => [String(k)], what: 'a tuple returned FROM A CALL with string elements is owned by the caller, block and elements both - the binding built its free record from the LITERAL, and a call has none, so the whole record was dropped. Was 3.00 blocks / 31.00 B per iteration, now flat at 7 blocks / 4,230 B at n=100,000 and 200,000, answers unchanged; a callee that returns its own PARAMETERS as a tuple is still refused, measured identical before and after' },
  { shape: 'vec-return-local-shape-d', kind: 'linear', n: 100000, expect: 'freed', tracks: 'todo-01M9J0E753N5RQG21E44D5J8ZW', src: 'examples/leak/vec_return_local_shape_d.ruu', args: (k) => [String(k)], what: 'shape D of the returned-Vec family, CLOSED: a Vec local declared fresh, handed a Vec this body built, the source re-pointed, the local returned. It went 4.00 blocks / 136.00 B -> 3.00 / 112.00 (the store frees the block it replaces) -> 1.00 / 24.00 (the return proof accepts a local assigned only from blocks this frame built) -> FLAT at 7 blocks / 4,230 B at n=100,000 and 200,000 (the assigned local frees its FINAL value at exit), answers identical throughout. A PROOF IS ALLOWED TO BE SHORT WHEN THE LANGUAGE FORBIDS THE HARD INPUT: reading the source after `out = ops` does not compile (E0700, moved), so the retired-source rule is a check rather than an analysis' },
  { shape: 'field-read-bare', expect: 'freed', src: 'examples/leak/field_read_bare.ruu', args: (k) => [String(k)], what: 'a string field read into a binding that outlives the container, BARE form: 0.00 blocks / 0.00 B per iteration - the element walk frees the element\'s string field and the binding frees its own copy. It read 1.00 block / 32.00 B until the element-fields walk was granted, which needed a per-field freshness proof: the field is filled by a local this body built (a fresh string, mentioned only at the push and in its own assignments), not by a literal and not by a local mentioned elsewhere' },
  { shape: 'field-read-interp', expect: 'freed', src: 'examples/leak/field_read_interp.ruu', args: (k) => [String(k)], what: 'a string field read into a binding that outlives the container, INTERP form: 0.00 blocks / 0.00 B per iteration - the element walk frees the element\'s string field and the binding frees its own copy. It read 1.00 block / 32.00 B until the element-fields walk was granted, which needed a per-field freshness proof: the field is filled by a local this body built (a fresh string, mentioned only at the push and in its own assignments), not by a literal and not by a local mentioned elsewhere' },
  { shape: 'field-read-plus', expect: 'freed', src: 'examples/leak/field_read_plus.ruu', args: (k) => [String(k)], what: 'a string field read into a binding that outlives the container, PLUS form: 0.00 blocks / 0.00 B per iteration - the element walk frees the element\'s string field and the binding frees its own copy. It read 1.00 block / 32.00 B until the element-fields walk was granted, which needed a per-field freshness proof: the field is filled by a local this body built (a fresh string, mentioned only at the push and in its own assignments), not by a literal and not by a local mentioned elsewhere' },
  { shape: 'vec-return-assigned-final-read', ceilBlocks: 1 + 1 / CEILING_PIN_N, ceil: 24 + 1 / CEILING_PIN_N,  expect: 'leak', floorBlocks: 0.7, floor: 16, tracks: 'todo-01M9J0E753N5RQG21E44D5J8ZW', src: 'examples/leak/vec_return_assigned_final_read.ruu', args: (k) => [String(k)], what: 'NEGATIVE CONTROL for the assigned local\'s final value: the local is re-pointed to a fresh Vec and then READ OUT into another binding, so freeing it at the block\'s end would be a double free. The exit free must refuse, and does - 1.00 block / 24.00 B per iteration, answers correct, no crash' },
  { shape: 'vec-return-assigned-no-repoint', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 88 + 1 / CEILING_PIN_N,  expect: 'leak', floorBlocks: 1.7, floor: 80, tracks: 'todo-01M9J0E753N5RQG21E44D5J8ZW', src: 'examples/leak/vec_return_assigned_no_repoint.ruu', args: (k) => [String(k)], what: 'NEGATIVE CONTROL for the assigned-local return proof: the source of the move is NOT re-pointed, so two names still hold one block and a caller that owned it would free it twice. The proof must refuse, and does - 2.00 blocks / 88.00 B per iteration, answers correct. A widening that accepts this turns the row red instead of the program wrong' },
  { shape: 'vec-return-assigned-unproven-call', ceilBlocks: 2 + 1 / CEILING_PIN_N, ceil: 88 + 1 / CEILING_PIN_N,  expect: 'leak', floorBlocks: 1.7, floor: 80, tracks: 'todo-01M9J0E753N5RQG21E44D5J8ZW', src: 'examples/leak/vec_return_assigned_unproven_call.ruu', args: (k) => [String(k)], what: 'SECOND NEGATIVE CONTROL: the value moved into the returned local comes from a CALL, which is not a block this frame built. The proof must refuse, and does - 2.00 blocks / 88.00 B per iteration, answers correct' },
  { shape: 'block-tail-return', expect: 'freed', tracks: 'todo-01M9J0E753N5RQG21E44D5J8ZW', src: 'examples/leak/block_tail_return.ruu', args: (k) => [String(k)], what: 'a string returned as the block TAIL with no `return` keyword is owned by the caller, like a `return` - freshStringReturn walked for Return nodes and never looked at the block tail, so the caller never owned it. Was 1.00 block / 7.00 B per iteration, now flat at 7 blocks / 4,226 B at n=100,000 and 200,000, with the `return` spelling in the same program unchanged at 0.00. A tail that is a PATH is still refused, so the caller never frees what it does not own' },
  { shape: 'field-read-binding', kind: 'linear', n: 100000, expect: 'freed', tracks: 'todo-01MA2JD398XF6ZDNZABM2V4T7P', src: 'examples/leak/field_read_binding.ruu', args: (k) => [String(k)], what: 'THE INSTRUMENT FOR THE FIELD-READ RULE: a string field of a Vec element read into a binding that OUTLIVES the container, bare form. Nothing else in this table changes shape when the rule that decides what a field read hands back changes, which is why a rule change once doubled a leak and the gate had no opinion. Measured on 8e8c60e4 it read 1.00 block / 32.00 B per iteration (100,007 blocks / 3,204,230 B at n=100,000 to 200,007 / 6,404,230 at n=200,000), answers correct at both, and with the copy step alone (b796de23) it read 2.00 blocks / 55.00 B - the row was built to move when the rule moved. IT HAS NOW MOVED, AND THIS IS THE DIRECTION IT MOVED IN: with the field-read rule landed on this branch (a field read is marked and the consumer copies it, aef1fa92, and the body owns frees are flushed, f2e06059) the same fixture reads 0.00 blocks / 0.00 B per iteration at n=100,000 AND at n=200,000, so the leak this row was written to watch is gone and the row is a freed row. A freed row is the stronger declaration rather than a weaker one: the exact pair must be equal at both sizes, so a copy that comes back without its free reds this row instead of passing under a floor' },
  { shape: 'return-global-struct', expect: 'freed', n: 2000, src: 'examples/leak/slg_m2.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done slg-m2 ${k} acc ${24 * k}`, what: 'A STRUCT LOCAL INITIALISED FROM A CALL WHOSE CALLEE RETURNS A MODULE GLOBAL. The callee copies the global on the way out, so the returned block is the caller\'s; before this row\'s fix the caller cloned that fresh block a second time and neither was freed - 2.00 blocks / 16.00 B per call, measured at 2a96eff6. Now the binding takes the returned block and frees it at the end of the block: 0.00 / 0.00 at n=2,000 and 4,000, answer acc=24n at both.' },
  { shape: 'return-built-string-field', expect: 'freed', n: 2000, src: 'examples/leak/struct_local_one_string.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done struct-local-one-string ${k} acc ${20 * k}`, what: 'A STRUCT LOCAL RETURNED FROM A CALL WHOSE FIELD IS A STRING THE CALLEE BUILT (`to_string` plus an append, returned as `P { a: s }`). Was 3.00 blocks / 48.00 B per call at 2a96eff6: the return proof refused the field, so the caller kept the string forever. Now the field is freed on the exit path as well as at the block\'s end - 0.00 / 0.00 at both sizes, answer acc=20n.' },
  { shape: 'kit-metrics-return', expect: 'freed', n: 2000, src: 'examples/leak/kit_metrics_return.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done kit-metrics-return ${k} acc 0`, what: 'THE KIT\'S PER-FRAME SHAPE: `struct { f: ttf::Font, titles: Vec<string> }` returned by value from a call once a frame, the face copied out of a module global. This is the shape the font work pays every frame. Was 5.00 blocks / 392.00 B per call at 2a96eff6 - the field proof refused a module global, so the whole return proof refused - and reads 0.00 / 0.00 now at n=2,000 and 4,000. It is the shape, not the kit\'s call site: the kit\'s own label path is measured separately.' },
];
