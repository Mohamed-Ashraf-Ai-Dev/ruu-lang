// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The shape table, in one place, because two readers need it: tools/leak-check.mjs measures
// every row here, and tools/leak-gate.mjs decides whether the measurement covers the table.
// The gate derives its expected set from this list and keeps its own MUST_HAVE presence check,
// so a row added here is expected there with no edit, and a row deleted here still reds it.
// The length a string has at iteration i in vec_element_string_field.ruu: to_string(1000 + i) plus
// the sixteen x's it appends. Written as arithmetic rather than as a recorded number so the declared
// answer follows the fixture if the fixture's text changes - which is the point of declaring it.
const stringLenAt = (i) => String(1000 + i).length + 16;
const stringLenSum = (n) => { let total = 0; for (let i = 0; i < n; i++) total += stringLenAt(i); return total; };
// THE NUMBER OF CHARACTERS in the decimal form of 0..n-1, which is what a fixture that prints
// len(to_string(i)) accumulates. IT IS NOT THE SUM OF THE DIGITS, and the two agree only up to nine:
// at i=9 both give 1, at i=10 this gives 2 and the digit sum gives 1. It is named digitLen for that
// reason - it used to be digitSum, which was right for the first ten inputs and silently wrong after
// them, and a reader who trusted the name got a wrong total out of it.
const digitLen = (n) => { let total = 0; for (let i = 0; i < n; i++) total += String(i).length; return total; };
// THE SAME, FROM A BASE: a fixture that accumulates len(to_string(1000 + i)) over i in 0..n-1. Written
// as arithmetic for the same reason as the two above - the declared answer follows the fixture's text.
const lenSumFrom = (base, n) => { let total = 0; for (let i = 0; i < n; i++) total += String(base + i).length; return total; };

// THE OWNERSHIP FAMILY'S PRINTED acc, AS ARITHMETIC. Every ownership row accumulates
// len(to_string(i) + "-owned") over i in 0..n-1, which is the decimal length of each i plus six, so
// the total is digitLen(n) + 6n; the question pair accumulates one byte more an iteration, which is
// the 7 in its own helper. Written as arithmetic for the reason stringLenAt is: a pasted total is a
// snapshot that goes stale silently at the first n nobody measured, and this total is the number
// those rows exist to prove right.
const ownershipAcc = (n) => digitLen(n) + 6 * n;
// The running sum both match-arm fixtures print: sum of the decimal lengths of 0..k-1, which is what
// `len(to_string(i))` accumulates over the loop. Computed rather than written down, so a row cannot go
// stale against its own fixture.
const matchArmAcc = (k) => { let n = 0; for (let i = 0; i < k; i++) n += String(i).length; return n; };
// The accumulator native_result_freed.ruu prints: sum of (i + floor(i/3)) over i in 0..n-1, which is
// what `parse_int(to_string(i))? + div_floor(i, 3)?` accumulates. Written as arithmetic for the reason
// every other total here is: a pasted number goes stale at the first n nobody measured.
const nativeResultAcc = (n) => { let t = 0; for (let i = 0; i < n; i++) t += i + Math.floor(i / 3); return t; };
const ownershipQuestionAcc = (n) => digitLen(n) + 7 * n;
// THE FIVE ROWS THAT CANNOT DECLARE AN ANSWER, NAMED RATHER THAN LEFT SILENT. Each prints only
// "done <name> <n>" - the argument echoed back, with nothing computed from it on any line - so a
// declared answer would be that same echo, worth no more than the done-plus-last-arg check the tool
// already runs. Their output catches a loop that stops short and cannot catch wrong arithmetic.
// tests/leak_answer_coverage.test.js holds this list to exactly these five and reds a row that
// carries neither a declaration nor a place here, so a row cannot be exempt by saying nothing.
export const ECHO_ONLY_ROWS = ['once-at-module-scope', 'generic-field-literal-box', 'generic-field-local-bound-box', 'struct-vec-field-integration-nested', 'callee-local-string'];
const echoOnly = 'echo-only: the fixture prints "done <name> <n>" and nothing computed from n, so a declared answer would be the echo itself - no stronger than the done-plus-last-arg check already in the tool';

export const SHAPES = [
  // EVERY ROW IS MEASURED AT AN n WHERE THE PEAK-RSS WITNESS CAN RESOLVE A LEAK. One page of RSS swing
  // is PAGE_SWING_BYTES (tools/leak/verdict.mjs), so a row's witness resolution is that page over its
  // own n. At n=2,000 it is 325,059/2,000 = 162.5 B an iteration, twenty times the 8 B bar: on such a
  // row the exact counter is right and the witness is blind, and the witness is the only thing that
  // stops the counter being the sole evidence. Twenty-one rows were measured there; they run at
  // n=100,000 now, where the same page is 3.25 B an iteration. THE BLINDNESS THE RAISE BOUGHT, IN ONE
  // NUMBER: 162.5 down to 3.25. Two of the twenty-one could not follow on n alone - one had a declared
  // answer true only below n=9,000 and one an int32 accumulator that overflowed at the 2n count the
  // pair needs - and both are fixed in place rather than left behind at the blind n.
  // A DECLARED TOTAL, ON THE THREE SHAPES WHOSE COST IS A FIXED SET OF BLOCKS. Every other judgement
  // in this table is a rate: the pair equality on a freed row, the floor on a declared leak, the
  // ceiling on a clean construct. A rate cancels a constant, so a block allocated once and never freed
  // reads the same at n and at 2n and clears all three. capBytes is the total the counter reads at
  // exit at atN, and it is the only judgement here that can see that shape.
  //
  // The three caps are MEASURED, not derived, on b1abf9bd at the n named in each row, and each IS the
  // measurement rather than the measurement plus slack. Slack of one 32-byte block would be exactly
  // the smallest one-time allocation this cap exists to catch, so a cap with slack in it is a cap
  // with a hole the size of its own margin.
  // THE ONE-TIME ALLOCATION, AS A ROW. A module-level Vec filled once is alive for the program's
  // life, so its 64 bytes are allocated once and never freed - and every rate in this table is blind
  // to it. The cap is what sees it: 4,330 B at n=10,000 with the module-level push, 4,266 B without
  // it, both measured on b1abf9bd. A re-measurement of this cap carries one line saying what changed
  // and why the new total is the honest one: a cap that moves without a sentence is a leak absorbed.
  { shape: 'once-at-module-scope', expect: 'leak', kind: 'bounded', capBytes: 4330, atN: 10000, src: 'examples/leak/once_at_module_scope.ruu', args: (k) => [String(k)], answerNone: echoOnly, what: 'a module-level Vec filled once and never dropped: 64 B of one-time allocation, invisible to every rate, 4,330 B at n=10,000 against 4,266 B with the push removed' },
  { shape: 'vecint', expect: 'freed', capBytes: 4262, atN: 10000, what: 'Vec<int32> local, 8 pushes, dropped (measured 4,262 B at n=10,000, and the cap IS the measurement)' },
  { shape: 'vecgrow', expect: 'freed', what: 'Vec<int32> grown to 64, old buffers dropped' },
  { shape: 'string', expect: 'freed', what: 'concat string compared right away' },
  { shape: 'vecstring', expect: 'freed', what: 'Vec<string> with one push' },
  { shape: 'structstring', expect: 'freed', capBytes: 4268, atN: 10000, what: 'struct holding a string (measured 4,268 B at n=10,000, and the cap IS the measurement)' },
  { shape: 'closurevec', expect: 'freed', what: 'closure capturing a Vec' },
  { shape: 'movevec', expect: 'freed', what: 'move closure capturing a Vec (original and copy)' },
  { shape: 'vecvec', expect: 'freed', what: 'Vec<Vec<int32>> holding one inner Vec' },
  { shape: 'stringarg', expect: 'freed', what: 'a fresh concat string passed to a function' },
  { shape: 'veccallback', expect: 'freed', what: 'a Vec passed to a closure' },
  // THE BYTES RESULTS THE CALLER NOW OWNS. binary::concat, binary::repeat and binary::zero each build
  // their own block (bin_new) on every return path, so the block nobody else holds belongs to the
  // caller's binding. They were outside FRESH_BYTES_NATIVES because the derivation could not see a
  // block built in a local and returned; the helper-return rule sees it, and these three rows are what
  // proves the free actually lands. The input is built once, outside the loop, so the slope is the
  // shape's own allocation.
  { shape: 'bytes-concat', expect: 'freed', src: 'examples/leak/leakcheck.ruu', args: (k) => ['bytes-concat', String(k)], what: 'binary::concat of a 4-byte block, result read and released' },
  { shape: 'bytes-repeat', expect: 'freed', src: 'examples/leak/leakcheck.ruu', args: (k) => ['bytes-repeat', String(k)], what: 'binary::repeat of a 4-byte block, result read and released' },
  { shape: 'bytes-zero', expect: 'freed', src: 'examples/leak/leakcheck.ruu', args: (k) => ['bytes-zero', String(k)], what: 'binary::zero(4), result read and released' },
  // A COPY MUST COST AN ALLOCATION, and this is the only place the language can say so: bytes have no
  // mutator, so an aliased copy is invisible to a program that only reads. The source is built once
  // outside the loop, so the allocation an iteration is the copy itself, and the vacuity clause is the
  // reader that reds: with the alias body in place the row allocates nothing per iteration and is
  // refused as vacuous before any claim about the slope is made. Measured both ways.
  { shape: 'bytes-copy', expect: 'freed', src: 'examples/leak/leakcheck.ruu', args: (k) => ['bytes-copy', String(k)], what: 'binary::copy of a 4-byte block: the copy allocates, and the result is released' },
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
  { shape: 'holders-source-first', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/holders.ruu', args: (k) => ['source-first', String(k)], ranAnswer: (k) => `done source-first ${k} ${3 * k}`, what: 'a Vec<Tag> whose source string outlives the push (measured 1 block / 32 B per iteration)' },
  { shape: 'holders-copy-first', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/holders.ruu', args: (k) => ['copy-first', String(k)], ranAnswer: (k) => `done copy-first ${k} ${7 * k}`, what: 'the same, with the copy holder dying first (measured 1 block / 32 B per iteration)' },
  { shape: 'mixed-push', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/mixed_push.ruu', args: (k) => ['x', String(k)], ranAnswer: (k) => `done mixed ${k} ${2 * k + 4}`, what: 'a mixed holder shape (measured 1 block / 32 B per iteration)' },
  { shape: 'copy-count-shared', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 0.9, floor: 30, src: 'examples/leak/copy_count.ruu', args: (k) => ['shared', String(k), '1'], ranAnswer: (k) => `done shared ${k} 1 ${4 * k}`, what: 'a shared holder counted per read (measured 1 block / 32 B per iteration)' },
  // rebind_push leaks at TWICE the slope of the others, 2 blocks and 64 B per iteration, and that is
  // the expected signature rather than an anomaly: it is the shape that rebinds the source after the
  // push, so it touches two payloads per iteration.
  { shape: 'rebind-push', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 1.8, floor: 60, src: 'examples/leak/rebind_push.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done rebind ${k} ${2 * k}`, what: 'a holder that rebinds the source after the push (measured 2 blocks / 64 B per iteration)' },
  // THREE ROWS WHOSE FIXTURES CAME INTO THE REPO ON 25 DEC, and the decomposition they belong to.
  //
  // THE RETURNED-STRUCT DECOMPOSITION, four points, each one a file in this directory and each one
  // measured with the exact counter from this tree at n=2,000 -> 4,000, the slope between the two
  // sizes so the 4,096-byte stdio floor cancels:
  //
  //   returned_struct_assigned_field_flat.ruu    assignment, no return        0.00 blocks /  0.00 B
  //   struct_local_one_string.ruu                literal field from a local  0.00 blocks /  0.00 B
  //   returned_struct_literal_built_field.ruu    literal field from a call   2.00 blocks / 21.00 B
  //   returned_struct_assigned_field.ruu         assignment AND return       3.00 blocks / 37.00 B
  //
  // READ AS A TABLE RATHER THAN AS FOUR UNRELATED ROWS, because that is the finding: neither the
  // assignment nor the return is a cost on its own - the flat control and the local-in-the-literal
  // form are both flat - and the two shapes that cost are the ones where the field's block reaches
  // the caller with no owner, built in the literal from a call (2.00 / 21.00, 4,007 blocks / 45,116 B
  // to 8,007 / 87,116) or assigned and then returned (3.00 / 37.00, 6,007 / 77,116 to 12,007 /
  // 151,116). A fix that closes one and leaves the other is a partial fix, and which row moved is
  // what says so.
  //
  // THE BYTE RATE OF THE 3.00 ROW DEPENDS ON n AND THAT IS NOT DRIFT: the block it retains is the
  // string's buffer, and to_string(i) is longer at larger i. At n=100,000 -> 200,000 the same fixture
  // reads 3.00 blocks / 39.00 B (300,007 / 3,793,120 and 600,007 / 7,693,120). The floors below are
  // windows rather than one number for exactly this reason: these rows now run at n=100,000, where the
  // 3.00 row reads 3.00 blocks / 39.00 B and the 2.00 row 2.00 / 23.00, both inside their windows
  // (35..45 and 20..26). A re-run at another n re-states its bytes, and a rate that leaves its own
  // window at the new n is a finding, not a value to nudge.
  { shape: 'returned-struct-assigned-field', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 2.9, floor: 35, ceilBlocks: 3.5, ceil: 45, src: 'examples/leak/returned_struct_assigned_field.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done returned-struct-assigned-field ${k} acc ${digitLen(k)}`, what: 'a struct returned from a function whose string field was ASSIGNED: the caller never frees the returned field (measured 3.00 blocks / 37.00 B an iteration at n=2,000, 39.00 B at n=100,000 because the retained block is the string buffer and the string grows). The no-return control is flat and a returned struct whose field was set in the literal from a local reads 0.00 as well, so the assignment and the return together are the whole cost' },
  { shape: 'returned-struct-literal-built-field', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.9, floor: 20, ceilBlocks: 2.5, ceil: 26, src: 'examples/leak/returned_struct_literal_built_field.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done returned-struct-literal-built-field ${k} acc ${digitLen(k)}`, what: 'a returned struct whose string field is built IN THE LITERAL from a call, with no local between: the caller never frees the field (measured 2.00 blocks / 21.00 B an iteration, 4,007 blocks / 45,116 B to 8,007 / 87,116 at n=2,000 -> 4,000). The local-in-the-literal form and the no-return form are both flat, so this row is the one that isolates the call result stored straight into the literal' },
  { shape: 'returned-struct-assigned-field-flat', expect: 'freed', n: 100000, src: 'examples/leak/returned_struct_assigned_field_flat.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done returned-struct-assigned-field-flat ${k} acc ${digitLen(k)}`, what: 'THE CONTROL for returned-struct-assigned-field: the same assignment and the same field read, built and dropped in the caller loop with no struct crossing a return. 7 blocks / 4,226 B at n=2,000 and 4,000, flat. It is a row because the pair is the claim: the assignment alone is free and the hand-off is the whole cost' },
  // THE p6 SHAPE, KEPT AS A MEASUREMENT AND NOT AS A MECHANISM. The row that named a veto in a call
  // through a function-valued field was WITHDRAWN on 25 Dec, not rewritten: the direct-call control
  // (fn_field_call_string_arg_direct.ruu, same body, take(v) instead of (h.f)(v), no struct) reads
  // the same 1.00 block / 32.00 B, so there is no field-specific veto to find. What the pair does
  // show is REASSIGNMENT plus A HAND-OFF: reassign then pass by value 1.00 / 32.00, reassign then
  // push into a Vec<string> 1.00 / 32.00, reassign then read with len() and hand it to nobody 0.00,
  // no reassignment with the same callee 0.00, and a single-expression concat with the same callee
  // 0.00 - all five measured on 142f4f01. So this row pins the number for the shape that exists and
  // its name is the fixture's, not a mechanism's.
  { shape: 'fn-field-call-string-arg', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 30, ceilBlocks: 1.5, ceil: 40, src: 'examples/leak/fn_field_call_string_arg.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done fn-field-call-string-arg ${k} ${2 * (digitLen(k) + 16 * k)}`, what: 'a reassigned string local handed by value to a callee and then pushed into a Vec: 1.00 block / 32.00 B a call (2,007 blocks / 68,226 B to 4,007 / 132,226 at n=2,000 -> 4,000, and the same 32.00 B at n=100,000). The call goes through a function-valued field and the direct-call control reads the same, so the field is NOT the mechanism - the withdrawn row is named in the comment above and the pair that leaks is reassignment plus a hand-off' },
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
  // A GENERIC STRUCT'S FIELD ASSIGNED A CONSTANT-FOLDED LITERAL, AND ITS CONTROL. The pair is the
  // claim: the literal form leaks the struct's box because the store rule's `bad` flag - correct
  // about the static bytes it protects - also suppresses the exit free; the runtime form builds the
  // value, the rule says built, and the same program is flat. Named by RUU_DBG_STORE on 009b5674:
  // "SETBAD notBuilt@top stmt=ExprStmt" and "RESULT field=name writes=1 bad=true ret=false" for the
  // literal form, "bad=false ret=true" for the runtime one. todo-01MASRGKRA926DHS6EZ0DJHRSR.
  { shape: 'generic-field-literal-box', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 6, ceilBlocks: 1.1, ceil: 10, src: 'examples/leak/generic_field_literal_box.ruu', args: (k) => [String(k)], answerNone: echoOnly, what: 'a generic struct whose string field is assigned a literal the front end folds: the VALUE is correctly never freed and the BOX is never freed either, because one flag decides both (measured 1.00 block / 8.00 B an iteration at 009b5674; todo-01MASRGKRA926DHS6EZ0DJHRSR)' },
  { shape: 'generic-field-local-bound-box', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.9, floor: 9, ceilBlocks: 2.1, ceil: 13, src: 'examples/leak/generic_field_local_bound_box.ruu', args: (k) => [String(k)], answerNone: echoOnly, what: 'the local-bound-once shape: a runtime-built string goes through a local before it is stored in the field, so the store rule sees a NAME and its built() excludes a Path by construction - the box and the field block both stay (measured 2.00 blocks / 11.00 B an iteration, identical with and without 0014). The direct form beside it is flat, which is what makes this the binding and not the value (todo-01MASRGKRA926DHS6EZ0DJHRSR)' },
  { shape: 'generic-field-runtime-box', expect: 'freed', n: 100000, src: 'examples/leak/generic_field_runtime_box.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done generic-field-runtime-box ${k}`, what: 'THE CONTROL for generic-field-literal-box: the same generic struct, built and assigned in the same loop, with the assigned value built at runtime so the store rule says built. 7 blocks / 4,242 B at n=2,000 and 4,000, flat. A fix that frees the field static bytes moves or crashes this row; a fix that only stops vetoing the box leaves it exactly here, which is what must happen when the leak half goes flat' },
  { shape: 'result-rand-int-in', expect: 'freed', src: 'examples/leak/resultprobe.ruu', args: (k) => ['rand-int-in', String(k)], what: 'rand::int_in matched at the call site: the Result block is freed, nothing retained (was 1 block / 16 B per iteration)' },
  { shape: 'result-rand-pick', expect: 'freed', src: 'examples/leak/resultprobe.ruu', args: (k) => ['rand-pick', String(k)], what: 'rand::pick matched at the call site: the Result block is freed, nothing retained (was 1 block / 16 B per iteration)' },
  { shape: 'result-str-insert', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 6, src: 'examples/leak/resultprobe.ruu', args: (k) => ['str-insert', String(k)], answerLines: (k) => [`acc=${6 * k}`, `done str-insert ${k}`], what: 'string::insert matched at the call site: the RESULT block is freed; the returned string bytes are a separate allocation the freshness table does not cover (measured 1 block / 7 B per iteration, was 2 / 23)' },
  { shape: 'result-str-remove', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 3, src: 'examples/leak/resultprobe.ruu', args: (k) => ['str-remove', String(k)], answerLines: (k) => [`acc=${3 * k}`, `done str-remove ${k}`], what: 'string::remove matched at the call site: the RESULT block is freed; the returned string bytes are a separate allocation the freshness table does not cover (measured 1 block / 4 B per iteration, was 2 / 20)' },
  // THE PRICE OF THE PUSH REFUSAL, PINNED RATHER THAN NOTED. A push of a VARIABLE gets no element
  // free, because the fields inside the copy it stores are the caller's: tests/vec_param_string_push_free
  // exits 134 on the head that deleted the refusal. What the refusal costs is two 16-byte element
  // blocks an iteration, left live on purpose, and this row is where that number lives. A change that
  // makes it three blocks reds here instead of being noticed by nobody; a change that makes it zero
  // has to prove in its own commit what it established about the fields inside those copies.
  { shape: 'vec-elem-pushed-variable', kind: 'linear', n: 200000, expect: 'leak', floorBlocks: 1.8, floor: 30, src: 'examples/leak/vec_elem_pushed_variable.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done vec-elem-pushed-variable ${k} acc ${(k * (k + 3)) / 2} p 7 9`, what: 'a Vec that was pushed a variable keeps its element free refused: two 16-byte element blocks an iteration stay live (measured 2 blocks / 32 B per iteration), and that is the safe direction against the crash the free causes' },
  { shape: 'holders-literal', expect: 'freed', src: 'examples/leak/holders.ruu', args: (k) => ['literal', String(k)], what: 'the same fixture with a literal source: retains nothing, identical pair at n and 2n' },

  // A HEAP STRING PASSED TO A CALLEE THAT READS IT (todo-01MB8GAC2K5VQM95C92EDFB5BC). The row was
  // 1.00 block / 32 B per call and nothing freed it; a read-only native call now counts as a plain
  // read, so the parameter is a borrow, the caller keeps ownership and frees. ONE CALL FORM PER
  // FIXTURE: with the by-value and the `&s` arms in the same function, `&s` puts the name in
  // borrowedLocals for the whole function and the free in the other branch is suppressed.
  { shape: 'byvalue-reading-callee', kind: 'linear', n: 100000, expect: 'freed', src: 'tests/leak-string-param/byvalue_reading_callee.ruu', args: (k) => [String(k)], answerLines: (k) => [`done bv ${k} ${lenSumFrom(1000, k)}`], what: 'FREED: a heap string passed BY VALUE to a callee that reads it with string::char_len. THE AFTER FIGURE IS THIS ROW\'S OWN MEASURED PAIR below - it is not restated here, because a number written twice is a number that goes stale in one of the two places. THE BEFORE FIGURE, which nothing measures any more: 1.00 block / 32 B per call, read on f333848e5e345bcc068021e2060fc3691891c99c with the fix stashed, and the after tree was 4c0a6bf5453bf1c063647c0d3def482ea3489bac in /tmp/n28. The shim was silent at n=2,000 and n=4,000 on both' },
  { shape: 'unused-string-param', expect: 'freed', src: 'tests/leak-string-param/unused_param.ruu', args: (k) => [String(k)], answerLines: (k) => [`done c1 ${k} 0`], what: 'CONTROL for byvalue-reading-callee: an empty body with an unused string parameter. Freed before AND after the fix - the callee keeps nothing, so it was already a borrow parameter and the caller already freed. The rule working, which is why the defect needs a callee that READS its argument. The figure is this row\'s measured pair' },
  { shape: 'void-string-callee', expect: 'freed', src: 'tests/leak-string-param/void_callee.ruu', args: (k) => [String(k)], answerLines: (k) => [`done c3 ${k}`], what: 'CONTROL for byvalue-reading-callee: a void-returning callee with an empty body, built string. Freed, so the defect is not the return path. The figure is this row\'s measured pair' },
  { shape: 'returning-string-callee', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 5, src: 'tests/leak-string-param/returning_callee.ruu', args: (k) => [String(k)], answerLines: (k) => [`done c4 ${k} ${1000 + k - 1}`], what: 'STILL LEAKING, and unchanged by the string-parameter fix: a callee that RETURNS its parameter, so the block leaves the frame and no drop may be armed there. The rate is this row\'s measured pair, and the before/after pair was read on f333848e5e345bcc068021e2060fc3691891c99c (fix stashed) and 4c0a6bf5453bf1c063647c0d3def482ea3489bac (with it), identical to the block. The cost is the returned value\'s assignment, a different defect, and it is declared rather than fixed so the fix above cannot be credited with it' },
  { shape: 'literal-string-arg', expect: 'freed', src: 'tests/leak-string-param/literal_arg.ruu', args: (k) => [String(k)], answerLines: (k) => ['sha256!', `done literal ${k} ${lenSumFrom(1000, k)}`], what: 'GUARD for any rule that frees a string parameter: a LITERAL argument is a static pointer in the module globals, and a withdrawn drop rule freed it - "free(): invalid pointer", and two calls to the same literal gave dfree a DOUBLE FREE. Asserting the two printed lines is the point: an allocation-only check would pass either way' },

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
  { shape: 'field-vec-three', expect: 'freed', n: 100000, src: 'examples/leak/field_vec_three.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done fld-three ${k}`, what: 'the struct\'s owned Vec<int32> field built by Vec::from([...]) in the literal: header and payload, 2.00 blocks / 48 B per iteration, because the Vec-field branch accepted only Vec::new() as fresh and refused from([...]) - the same narrow predicate the element walk carried. The empty-field control was flat at 7 blocks / 4,226 B throughout; now this is too, at n=2,000 and 4,000' },
  { shape: 'field-vec-three-nested', expect: 'freed', n: 100000, src: 'examples/leak/field_vec_three_nested.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done fld-three-nested ${k}`, what: 'the same field one struct level down: 2.00 blocks / 48 B per iteration, the same price as flat, closed by the same predicate swap; reads 7 blocks / 4,226 B at n=2,000 and 4,000' },
  { shape: 'element-clone-two', expect: 'freed', n: 100000, src: 'examples/leak/element_clone_two.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done ctn-two ${k}`, what: 'a Vec<Plain> built by Vec::from([...]) over an array literal: each element is a block the literal cloned, and vec_from copies the slots, so the Vec owns them. Was 2 blocks / 32 B per iteration - the element-free proof was gated on Vec::new() alone, so this Vec was dropped with a plain free and every element block leaked. Now 0.00 / 0.00 at n=2,000 and 4,000 (7 blocks / 4,226 B constant, the same as the push-built control), and the nested fixture still reads 2.00 / 32.00 because its elements are one level deeper - that row stays a declared leak.' },
  { shape: 'element-clone-nested', expect: 'freed', n: 100000, src: 'examples/leak/element_clone_nested.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done ctn-nested ${k}`, what: 'a Vec<Out2> built by Vec::from([...]) where Out2 holds a nested struct In2: the nested field is BOXED, so one element is two blocks. Was 2 blocks / 32 B per iteration - vecOfScalarStructName requires every field to be primitive, so a struct field returned null and the element-free analysis was silently never armed. Now 0.00 / 0.00 at n=2,000 and 4,000 (7 blocks / 4,226 B, the same as the flat 24-byte control, which is unchanged), because the element-fields walk names the nested offset and frees that block before the element block' },
  { shape: 'struct-vec-field-integration-flat', expect: 'freed', n: 100000, src: 'examples/leak/owned_vec_field_flat.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done copy-struct-owned-vec ${k}`, what: 'INTEGRATION, both mechanisms in one program: the struct element owns a Vec field (2 blocks / 48 B) and the container clones each element (1 block / 16 B). Was 3 blocks / 64 B per iteration. Now 0.00 / 0.00 at n=2,000 and 4,000: the element-fields walk names the Vec field offset and frees it as a Vec before the element block, so this row closed with the element-nested unit rather than with the struct-field unit it was declared against. field-vec-three still reads 2.00 / 48.00, so the struct LOCAL field mechanism it names is untouched.' },
  { shape: 'struct-vec-field-integration-nested', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 3.6, floor: 68, tracks: 'todo-01M96DVY40AT647V5DQTCXNA4P + todo-01M9HZGKE53H5HM8FQYCCVPNX4', src: 'examples/leak/owned_vec_field_nested.ruu', args: (k) => [String(k)], answerNone: echoOnly, what: 'INTEGRATION, both mechanisms one level down: field 2 blocks / 48 B plus the nested element clone 2 blocks / 24 B (measured 4 blocks / 72 B per iteration). Closes when both owners have landed, not before' },
  // THE INTERACTION ROWS, three of them, because two would have pinned the wrong cause. Measured
  // 2026-12-12 on this tree with the exact counter, n=100000 against 200000: the shape alone read
  // 2.00 blocks / 21.0 B a call, the same shape with a neighbour branch that builds and compares a
  // second string read the same 2.00 / 21.0, and the same neighbour branch RETURNING instead of
  // falling through read 3.00 / 29.0. So a neighbour does not move a shape's number and a return
  // path does. The middle row is the control that says the third row's cause is the edge and not the
  // extra code; without it, "with a neighbour" would have been recorded as the cause and pinned.
  // RE-MEASURED 2026-12-25 at 38aa0e78. EVERY row below moved by exactly 1.00 block and 8.00 B, and
  // the allocation count fell by exactly 1.00 a call: the caller stopped cloning a struct block the
  // callee had already built. The freshness proof asked two questions with one answer - did the
  // callee build the BLOCK, and which FIELDS does it own - and refused both when a field failed, so
  // `let h = make(s)` cloned make's block and left make's block with no owner. 8.00 B is that block.
  // The 13.00 B that is left is the string field the struct holds: the escaping store, still open.
  // OWNER: todo-01M9MWKV09E4R3JGYZKMCZCC8H, the todo that asked for this fixture and was corrected by it.
  { shape: 'ownership-interaction-alone', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.2, ceil: 15, floorBlocks: 0.8, floor: 11, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['alone', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done alone ${k} bad 0`], what: 'the escaping store with the function to itself: caller builds the string, a callee stores it in a struct, the caller reads the stored bytes (measured 1.00 block / 13.0 B per iteration; was 2.00 / 21.0 until 38aa0e78 stopped the clone of a block the callee had already built)' },
  { shape: 'ownership-interaction-neighbour', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.2, ceil: 15, floorBlocks: 0.8, floor: 11, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['with-neighbour', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done with-neighbour ${k} bad 0`], what: 'THE CONTROL: the same shape plus a branch that builds and compares a second string and falls through. Reads the same 1.00 / 13.0 as the row above, so a neighbour by itself does not move the number and the row below is not explained by one' },
  { shape: 'ownership-interaction-early-return', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 2.2, ceil: 23, floorBlocks: 1.8, floor: 19, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['early-return', String(k)], answerLines: (k) => [`acc 0 bad ${k}`, `done early-return ${k} bad ${k}`], what: 'THE FINDING: the same branch as the row above, identical in what it builds and compares, except that it RETURNS instead of falling through to the tail: 2.00 blocks / 21.0 B against 1.00 / 13.0. One control-flow edge, one extra block a call, and no per-shape fixture can see it. It is the only row still a block above the base after 38aa0e78: the block is freed on the fall-through and not on a return taken inside an if' },
  // THE OTHER THREE EDGES, one row each, measured 2026-12-12 on main 425564d9 with the exact counter,
  // n=100000 against 200000. The question was whether the same ownership decision is dropped at every
  // edge a function can leave through. It was dropped at three of the four and not at the fourth:
  //   return edge     3.00 blocks / 29.0 B   (the row above)
  //   break edge      3.00 blocks / 34.0 B
  //   continue edge   3.00 blocks / 34.0 B
  //   loop exit       2.00 blocks / 21.0 B   <- the control: a loop that ends by its condition does not
  //                                             move the number, so it is the EDGE and not the loop
  // break and continue cost 34.0 B where the return edge cost 29.0, so they were not the same block:
  // same count, different size, and the SIZE is what named the cause. 34.0 - 21.0 = 13.0 was exactly
  // the fresh string the block declared (50.0 B with the fixture's suffix lengthened by 37), and the
  // proof that refused it was FREE_DENY holding Break and Continue, which its own two siblings in
  // llvm.js never held. cca0c895 took them out of it. 38aa0e78 then took the struct clone off all
  // three, so they read 1.00 / 13.0 - the loop-exit control's number, and the string alone.
  // OWNER: todo-01M9MWKV09E4R3JGYZKMCZCC8H, with the return row above.
  { shape: 'ownership-interaction-break-edge', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.2, ceil: 15, floorBlocks: 0.8, floor: 11, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['break-edge', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done break-edge ${k} bad 0`], what: 'the escaping store in a function whose loop is left by `break`: 1.00 block / 13.0 B per iteration, the same as the loop-exit control, because a break carries nothing and the block-end free stands (cca0c895). Was 3.00 / 34.0 before that, and 2.00 / 21.0 before 38aa0e78' },
  { shape: 'ownership-interaction-continue-edge', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.2, ceil: 15, floorBlocks: 0.8, floor: 11, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['continue-edge', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done continue-edge ${k} bad 0`], what: 'the same shape in a function whose loop body is left early by `continue`: 1.00 block / 13.0 B per iteration, the same as the break edge and the loop-exit control (cca0c895, then 38aa0e78). Was 3.00 / 34.0, the same denied string' },
  { shape: 'ownership-interaction-loop-exit', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.2, ceil: 15, floorBlocks: 0.8, floor: 11, tracks: 'todo-01M9MWKV09E4R3JGYZKMCZCC8H', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['loop-exit', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done loop-exit ${k} bad 0`], what: 'THE CONTROL for the two rows above: the same shape in a function with a loop that ends by its own condition, no break and no continue. Reads 1.00 block / 13.0 B, the same as the shape with no loop at all, so an edge that moves the number is an edge and not a loop' },
  // ONE LAYER OUT: a match arm that returns, a return from inside a nested block, and `?`. Measured
  // 2026-12-12 on main 425564d9, exact counter, llvm, n=100000 against 200000, same shape each time,
  // and every row re-measured at 38aa0e78 - each one moved by the same 1.00 block / 8.00 B:
  //   alone            1.00 block  / 13.0 B   (was 2.00 / 21.0)
  //   match-return     1.50 blocks / 17.0 B   the returning arm is taken on half the iterations, so
  //                                           the edge costs half of the return edge's +1 block
  //   nested-return    1.00 block  / 13.0 B   a return from inside a nested block costs NOTHING,
  //                                           where the same return at function level costs a block
  //   question         3.00 blocks / 45.0 B
  //   question-control 3.00 blocks / 45.0 B   the same Result built and unwrapped by hand, no `?`:
  //                                           the `?` version is never dearer than its control, so
  //                                           the edge adds nothing and the Result is the cost
  // The control row is why the `?` row can be read at all: a Result allocates by construction, and
  // without it the question row's blocks would have been recorded as the edge's price.
  // OWNER: todo-01M9NG07W22H7RWGSEJ8SCX5VX, which carries the function-level return against the edges.
  { shape: 'ownership-edge-match-return', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.75, ceil: 20, floorBlocks: 1.25, floor: 14, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['match-return', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done match-return ${k} bad 0`], what: 'the escaping store in a function with a match whose arm returns: 1.50 blocks / 17.0 B per iteration. THE CONTROL BELOW SAYS THIS IS THE MATCH AND NOT THE RETURN: the same match with no arm returning reads the same 1.50 / 17.0, so the figure belongs to the match and the returning arm costs nothing here' },
  { shape: 'ownership-edge-nested-return', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.2, ceil: 15, floorBlocks: 0.8, floor: 11, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['nested-return', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done nested-return ${k} bad 0`], what: 'THE SURPRISE: a return written inside a nested block expression reads 1.00 block / 13.0 B, the same as no edge at all, while the same return at the function\'s own level reads 2.00 / 21.0. The edge that costs is the function-level return, not a return anywhere' },
  { shape: 'ownership-edge-question', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.4, ceil: 16, floorBlocks: 0.7, floor: 9, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['question', String(k)], answerLines: (k) => [`acc ${ownershipQuestionAcc(k)} bad 0`, `done question ${k} bad 0`], what: 'the same shape in a function that propagates with `?`: 1.00 block / 13.0 B per iteration - THE SAME as its hand-unwrapped control below, which is the property tests/leak_ownership_interaction.test.js:127 asserts and the reason this row moved twice in one night. It read 3.00 / 43.9 on main, 2.00 / 27.9 once the wrapper fix made isFreshResultCall accept core::ok, and 1.00 / 13.0 once the Try emitter asked the same predicate about its operand instead of asking v.fresh - one hole at two sites, and the fixture is what proved the two sites disagreed. Measured at n=100,000 - the gate`s own n, where that is 200,000 blocks against a 1-block resolution, so this row is nowhere near the instrument`s floor and a fall below its own floor means the leak MOVED, not that it went under the noise. It read 3.00 / 43.9 before the Result-wrapper fix (isFreshResultCall accepting core::ok, commit below): the wrapper is 16.0 B of the drop, the payload is the 1.00 block that remains. Read it against the control row below, not against `alone`: a Result allocates by construction' },
  { shape: 'ownership-edge-question-control', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.4, ceil: 16, floorBlocks: 0.7, floor: 9, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['question-control', String(k)], answerLines: (k) => [`acc ${ownershipQuestionAcc(k)} bad 0`, `done question-control ${k} bad 0`], what: 'THE CONTROL for the `?` row: the same Result built and unwrapped by hand with a match, no `?` anywhere in the function. It read 3.00 blocks / 43.9 B until the Result-wrapper fix (isFreshResultCall accepting core::ok) and reads 1.00 block / 11.9 B after it, at n=100,000 - which is the no-cost baseline this fixture family records for every shape that does not return (1.00 block / 13.0 B). So this row no longer pins a leak above the baseline; what it pins now is the baseline itself, and a reading BELOW its floor means the row has stopped measuring the shape. THE PROSE ABOVE THE ROWS about the `?` edge was written when both halves read 3.00 and its magnitude has halved for the `?` row and gone for the control: whoever wrote that claim needs to re-read it against these numbers, and this lane is not restating their conclusion for them. This row said 52.0 B until 25 Dec and it has read 53.0 since before that - a number written in prose that nothing asserted, corrected here at 38aa0e78 when the row moved to 45.0' },
  // THE MATCH-ARM PAIR, and the two rows below are the gate for the arm-payload rule: the binding of an
  // `Ok(s)` payload is freed at the arm's end when the callee built the payload AND the arm cannot hand it
  // out. Both fixtures are the SAME shape with one thing changed - what the arm does with `s` - so a
  // reading that moves one and not the other is the rule reaching one arm and not the other.
  // Both measured at n=100,000, the gate's own n, exact counter, llvm host, on the tree that added the
  // rule: escape 200,014 blocks / 2,193,260 B, container 100,007 / 593,120, each identical on three
  // consecutive runs, so these are single values and not a range. THE ROW IS THE AUTHORITY: it measures
  // both on every gate run, and a figure here is a convenience that goes stale - the 200,009 / 2,193,141
  // that stood here first was measured BEFORE the escape fixture grew its `padok` lines, i.e. it
  // described a different program than the one the row runs.
  // THE RED-BEFORE IS DESCRIBED AND NOT QUOTED, because a quoted transcript is a copy of a program that
  // moves - it has already gone stale here once. With the escape gate deleted: the verdict print at
  // match_arm_payload_escape.ruu:28 reads false false, meaning the padding no longer holds the escaped
  // text; the accumulator print at :29 comes back 0 instead of the sum the row computes; the container
  // fixture's accumulator reads 12 where its sum is 5, which is a WRONG ANSWER rather than a leak; and
  // the page-protection shim reports class=A access-after-free on both. The rows themselves carry the
  // exact strings, and the rows measure them on every run - that is what makes these gates.
  { shape: 'match-arm-payload-escape', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.4, ceil: 10, floorBlocks: 0.7, floor: 4, tracks: 'todo-01MB98W0GZP6N2A7HYSTX51XQT', src: 'examples/leak/match_arm_payload_escape.ruu', args: (k) => [String(k)], answerLines: (k) => [`escaped=[4242]`, `padok true true`, `done ${k} ${matchArmAcc(k)}`], what: 'the `Ok(s)` payload RETURNED out of the arm inside a Result: 1.00 block / 7.0 B per iteration, which is the ESCAPED PAYLOAD and nothing else - the Result block it travels in is freed at the call site by the same Try-emitter fix that took its sibling row to 1.00, so what this row pins is a leak the rule is right to refuse. It read 2.00 / 21.9 before that fix, refused by the rule on purpose, because freeing it would free the block the caller now owns. The `padok` line is the assertion that matters: the padding is built from the escaped string AFTER the match, and it asks whether the padding still CONTAINS the escaped text and is longer than it - a content question, so a broken build makes that verdict line read false false and the row reds on CONTENT rather than on a magic number somebody would re-baseline. The fixture prints no padded number at all: quoting one would be quoting memory the allocator had already handed back' },
  { shape: 'match-arm-payload-container', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.4, ceil: 8, floorBlocks: 0.7, floor: 4, tracks: 'todo-01MB98W0GZP6N2A7HYSTX51XQT', src: 'examples/leak/match_arm_payload_container.ruu', args: (k) => [String(k)], answerLines: (k) => [`kept ${k} acc ${matchArmAcc(k)}`, `done ${k} ${matchArmAcc(k)}`], what: 'the same payload PUSHED into a Vec that outlives the arm: 1.00 block / 5.9 B per iteration, also refused - and the one that fails as a wrong answer if the refusal is removed' },
  // THE TWO LIVE USE-AFTER-FREES ON MAIN, and both rows declare a LEAK rather than a free because that is
  // what the fix buys: the block is not released while a callee may still hold it, so the wrong free became
  // a leak - the safe direction, declared here rather than absorbed. The assertion is the PRINTED VALUE,
  // because a use-after-free is not a leak and no allocation counter can see one: on main the first fixture
  // prints `k=[]` and the second `k=[k=[k=[k]`, and the interpreter prints `k=[a1]` for both.
  { shape: 'field-arg-kept', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 2.4, ceil: 15, floorBlocks: 1.7, floor: 8, tracks: 'todo-01MB9TY9HARRNPGX9NDD9KXTRS', src: 'examples/leak/field_arg_kept.ruu', args: (k) => [String(k)], answerLines: (k) => ['k=[a1]', `done field-arg-kept ${k}`], what: 'a STRUCT FIELD passed by value to a callee that keeps the pointer (`keep(p.s)` where keep stores into a module var). The outer retention veto counted a field read as a read that keeps nothing, so the block-end free released it and llvm read the dangling pointer back as empty. Now the call vetoes the struct free, so the field stays: 2.00 blocks an iteration declared, against a wrong answer before' },
  { shape: 'user-builtin-name-len', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.4, ceil: 6, floorBlocks: 0.7, floor: 2, tracks: 'todo-01MB6NMBQNG8MMM23BNJ02MQ83', src: 'examples/leak/user_builtin_name_len.ruu', args: (k) => [String(k)], answerLines: (k) => ['k=[a1]', `done user-builtin-name-len ${k}`], what: 'a USER FUNCTION named `len` that stores its argument. The builtin-name match at stringParamNotKept did not ask whether the name resolves to a user function with a body, so the parameter was judged a borrow, the caller freed the argument at its block end and the stored pointer dangled - `k=[k=[k=[k]` on llvm against `k=[a1]` on the interpreter. Now the name has to resolve to something with no body, so the parameter is a keeper and the block stays: 1.00 block an iteration declared' },
  // THE SURVEY, and it converged. Every construct below is the same escaping store with one construct
  // added, measured 2026-12-12 on main 425564d9 and re-measured 2026-12-25 at 38aa0e78, exact counter,
  // llvm, n=100000 against 200000. Every row lost the same 1.00 block / 8.00 B, which is the struct
  // clone the caller no longer makes:
  //   1.00 block  / 13.0 B - no cost: alone, with-neighbour, loop-exit, nested-return,
  //                          nested-block-yield, if-else, break-edge, continue-edge,
  //                          loop-break-nested
  //   1.50 / 17.0          - a `match` in the function, whether or not an arm returns
  //   2.00 / 21.0          - a return at the function's own level
  //   2.00 / 26.0          - a return from inside a closure
  //   3.00 / 45.0 and 3.00 / 45.0 - the `?` pair, where the Result is the cost and the `?` is not
  // Three classes cost a block above the base and they cost DIFFERENT sizes (21.0, 26.0, 45.0), so
  // they are not one mechanism with one payload. The nine constructs at 1.00 are what bound the
  // defect: a conditional, a loop that ends on its own, a nested block, a nested return, a break and
  // a continue are all free, so the cost is not "control flow" and not "a return anywhere".
  { shape: 'ownership-edge-match-fallthrough', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.75, ceil: 20, floorBlocks: 1.25, floor: 14, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['match-fallthrough', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done match-fallthrough ${k} bad 0`], what: 'THE CONTROL THAT CORRECTED THE ROW ABOVE: the same match with no arm returning reads 1.50 blocks / 17.0 B, the same as the match whose arm returns, so the 1.50 belongs to the match and the returning arm costs nothing here' },
  { shape: 'ownership-edge-if-else', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.2, ceil: 15, floorBlocks: 0.8, floor: 11, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['if-else', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done if-else ${k} bad 0`], what: 'NEGATIVE: a plain if/else with both branches falling through reads 1.00 block / 13.0 B, the same as no control flow at all' },
  { shape: 'ownership-edge-nested-block-yield', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.2, ceil: 15, floorBlocks: 0.8, floor: 11, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['nested-block-yield', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done nested-block-yield ${k} bad 0`], what: 'NEGATIVE, and the control for the nested-return row: the same nested block yielding a value instead of returning reads 1.00 / 13.0, so the nested block itself costs nothing either way' },
  { shape: 'ownership-edge-closure-return', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 2.3, ceil: 29, floorBlocks: 1.7, floor: 23, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['closure-return', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done closure-return ${k} bad 0`], what: 'a return from inside a closure: 2.00 blocks / 26.0 B per iteration, the largest edge in the family and a different size from the function-level return. It did NOT move with the break and continue rows in cca0c895: a closure is still refused by FREE_DENY. It did move with 38aa0e78, by the same 1.00 / 8.00 as every other row' },
  { shape: 'ownership-edge-loop-break-nested', kind: 'linear', n: 100000, expect: 'leak', ceilBlocks: 1.2, ceil: 15, floorBlocks: 0.8, floor: 11, tracks: 'todo-01M9NG07W22H7RWGSEJ8SCX5VX', src: 'examples/leak/ownership_interaction.ruu', args: (k) => ['loop-break-nested', String(k)], answerLines: (k) => [`acc ${ownershipAcc(k)} bad 0`, `done loop-break-nested ${k} bad 0`], what: 'a break out of a loop that sits inside a nested block: 1.00 block / 13.0 B since 38aa0e78, the same as the break edge at the function\'s own level, so nesting never changed the class. Was 3.00 / 34.0 before cca0c895' },
  // ONE HAND-OFF, TWO ROWS, AND THEY MUST STAY TWO. A Vec local that is declared fresh, handed a Vec
  // this body built, re-pointed and returned. Both rows are FREED on 50b5812c, which is the commit
  // that made the returned header and its buffer the caller's to release. Before it they read 4.00
  // blocks / 136.00 B (local) and 5.00 blocks / 200.00 B (rebuffer) per iteration, and they were
  // pinned at those numbers in this table on the tree that still had the leak.
  // THE REBUFFER TWIN IS NOT REDUNDANT. The two differ by exactly one 64-byte buffer per iteration -
  // the 16-byte class is identical in both at 6,001 blocks at n=2,000, three per iteration plus the
  // Result cell - so a header-only fix takes the first row to zero and leaves the second leaking. If
  // the two were one row, that fix would close both and the buffer row would go green while it was
  // still leaking.
  { shape: 'vec-return-local', kind: 'linear', n: 100000, expect: 'freed', src: 'examples/leak/vec_return_local.ruu', args: (k) => [String(k)], what: 'a Vec local that is reassigned and returned hands the caller a header nobody frees - freed on 50b5812c; it read 4.00 blocks / 136.00 B per iteration on main 81f5611f, the base before it (3 x 24 B in the 16-byte class plus one 64 B buffer)' },
  { shape: 'vec-return-rebuffer', kind: 'linear', n: 100000, expect: 'freed', src: 'examples/leak/vec_return_rebuffer.ruu', args: (k) => [String(k)], what: 'the same hand-off with the source re-pointed to a Vec that takes a buffer, so the header AND its 64 B buffer were the leak - freed on 50b5812c; it read 5.00 blocks / 200.00 B on main 81f5611f, the base before it (size=64 count 4,000 at n=2,000 against 2,000 in the local row)' },
  { shape: 'field-read-binding', kind: 'linear', n: 100000, expect: 'freed', tracks: 'todo-01MA2JD398XF6ZDNZABM2V4T7P + todo-01MAM4XJAQ9QPRM44RMAQ7HT3Q', src: 'examples/leak/field_read_binding.ruu', args: (k) => [String(k)], answerLines: (k) => ['1000xxxxxxxxxxxxxxxx', `done field-read-binding ${k} acc ${stringLenSum(k)}`], what: 'FREED, and it was 1.00 block / 32 B per iteration. The row used to say that was the cost of the field-read rule; it was the container all along, and examples/leak/vec_element_string_field.ruu - the same shape with the binding REMOVED - read the same 1.00 / 32 B, which is how the attribution was corrected. Measured on the tree that fixed it, under the LD_PRELOAD counter: 7 blocks / 4,226 B at n=2000 and 7 / 4,226 at n=4000, flat. Control holders.ruu literal mode 8 blocks / 4,234 B flat at both sizes. THE READ QUESTION IS ANSWERED, AND THE ANSWER WAS THE BUG: the read COPIES. The binding kept the block of the element with its own flag at 0, the teardown of the container freed that block, and every later read of the binding read freed bytes - empty on llvm and wasm, correct on the interpreter and js. The read now copies into a binding that outlives the container (and into a struct field that does), the copy belongs to the binding and is freed where the binding dies, and tests/field_read_binding_agreement.test.js asserts the value on all four backends. Measured here after the fix: 0.00 blocks / 0.00 B per iteration over 6.00 allocations, so the copy is made and freed and the count is unchanged' },
  // A FIELD READ TAKEN STRAIGHT OFF A CALL RESULT, the defect the commit below this row fixes. Its
  // fixture is the one tests/field_read_on_call_result.test.js builds, so the gate row and the lane test
  // read one shape and cannot drift apart; the test asserts the program's own answer, this row asserts
  // the count and the answer together.
  { shape: 'field-read-on-call-result', expect: 'freed', n: 100000, src: 'tests/field-read-on-call-result/field.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done field ${k} ${k * (k - 1) / 2}`, what: 'A FIELD READ TAKEN STRAIGHT OFF A CALL RESULT - `mkh(i).a`, where mkh returns a plain struct and the program has no optional anywhere. RED BEFORE, measured on 17dc2057 without the fix: 1.00 block / 24.00 B a call (2,007 blocks / 52,226 B at n=2,000 to 4,007 / 100,226 at n=4,000). The block the callee returned was nobody\'s and the read was its only use, so nothing freed it. With the fix the read frees it, restricted to a scalar field: 0.00 / 0.00 at both sizes. The two controls in the same fixture family (`let h = mkh(i); h.a` and a struct literal in the loop) were flat before and after, which is what says the block was the call\'s and not the loop\'s. The value has to survive the free: the sum of mkh(i).a is n(n-1)/2, 1,999,000 at n=2,000, and this row declares it. THE FIXTURE ACCUMULATOR IS INT64, and that is a fixture change and not a change of subject: with int32 the sum 0..n-1 passes 2^31-1 at i=65,536, so the 2n run died with "integer overflow: 2147516416 does not fit in int32" and the row could only be measured below n=32,768 while one page swing needs n>=40,633. The subject (a field read taken straight off a call result) and the rate are unchanged: 0.00 / 0.00 at n=100,000, and the answer there is n(n-1)/2 = 4,999,950,000, which is itself wider than int32.' },
  { shape: 'return-global-struct', expect: 'freed', n: 100000, src: 'examples/leak/slg_m2.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done slg-m2 ${k} acc ${24 * k}`, what: 'A STRUCT LOCAL INITIALISED FROM A CALL WHOSE CALLEE RETURNS A MODULE GLOBAL. The callee copies the global on the way out, so the returned block is the caller\'s; before this row\'s fix the caller cloned that fresh block a second time and neither was freed - 2.00 blocks / 16.00 B per call, measured at 2a96eff6. Now the binding takes the returned block and frees it at the end of the block: 0.00 / 0.00 at n=2,000 and 4,000, answer acc=24n at both.' },
  { shape: 'return-built-string-field', expect: 'freed', n: 100000, src: 'examples/leak/struct_local_one_string.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done struct-local-one-string ${k} acc ${stringLenSum(k)}`, what: 'A STRUCT LOCAL RETURNED FROM A CALL WHOSE FIELD IS A STRING THE CALLEE BUILT (`to_string` plus an append, returned as `P { a: s }`). Was 3.00 blocks / 48.00 B per call at 2a96eff6: the return proof refused the field, so the caller kept the string forever. Now the field is freed on the exit path as well as at the block\'s end - 0.00 / 0.00 at both sizes, answer acc=stringLenSum(n). THE DECLARED ANSWER HERE WAS WRONG ABOVE n=9,000, and that is why this row sat at n=2,000: acc = 20n holds only while to_string(1000+i) is four digits, so at n=41,000 the fixture printed 852,000 and the row declared 820,000. The declaration is now the digit sum, true at every n - 40,000 at n=2,000, 852,000 at n=41,000, 2,092,000 at n=100,000 - and the pair is [0 blocks, 0 B] at 100,000 and 200,000.' },
  { shape: 'kit-metrics-return', expect: 'freed', n: 100000, src: 'examples/leak/kit_metrics_return.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done kit-metrics-return ${k} acc 0`, what: 'THE KIT\'S PER-FRAME SHAPE: `struct { f: ttf::Font, titles: Vec<string> }` returned by value from a call once a frame, the face copied out of a module global. This is the shape the font work pays every frame. Was 5.00 blocks / 392.00 B per call at 2a96eff6 - the field proof refused a module global, so the whole return proof refused - and reads 0.00 / 0.00 now at n=2,000 and 4,000. It is the shape, not the kit\'s call site: the kit\'s own label path is measured separately.' },
  // THE SHAPE THE FIELD-STORE UNIT'S GATE DID NOT HAVE, and the reason it is here: 48 of 48 rows
  // were green on 410dad7e while a six-line program that stores two literals into one string field
  // exited 134 in munmap_chunk. The store arm set its per-field ownership flag to 1 after any store,
  // so the flag claimed the field held a heap block when it held a literal, and the next store freed
  // the program's own data. The flag now comes from the value (valueFresh, the same mark the own-flag
  // uses for the same question), and this row is the permanent case: it exits non-zero instead of
  // measuring when the flag goes back to being a claim about nothing.
  { shape: 'field-literal-store', expect: 'freed', n: 100000, src: 'examples/leak/field_literal_store.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done field-literal-store ${k} acc ${k}`, what: 'a literal, another literal, then a BUILT string into one string field, every other iteration: the flag that says the field owns a heap block must come from the value, so the literal store after a built string frees the block and leaves the flag at 0. On 410dad7e this fixture exits 139; on the base compiler it exits 0 but keeps 1,008 blocks / 8,687 B at n=2,000 (one per built string, the leak the field-store unit closed); with the flag taken from the value it reads 8 blocks / 4,242 B at both n, flat, over 1,014 and 2,014 allocations' },
  { shape: 'nested-field-from-local', expect: 'freed', n: 100000, src: 'examples/leak/nested_field_from_local.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done nested-field-from-local ${k}`, what: 'a nested struct field whose value is a LOCAL this block built and moved in: the In block is the field\'s, and it leaked 1.00 block / 16 B per iteration because the nested branch released a path only through the callee\'s return proof. The inline-literal control reads 7 blocks / 4,226 B flat at the same allocation count, so the leak was ownership and not work. Now 0.00 / 0.00 at n=2,000 and 4,000' },
  { shape: 'result-let-binding', expect: 'freed', capBytes: 4242, atN: 2000, n: 100000, src: 'examples/leak/result_let_binding.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done result-let-binding ${k}`, what: 'a fresh Result bound to a LET and then matched: 2.00 blocks / 32 B per iteration, because the box-free rule required a Result::Ok(...) constructor and the binding cloned a call result it could have taken. The direct-match control is flat at 7 blocks / 4,226 B; now so is this, at n=2,000 and 4,000 (measured 4,242 B at n=2,000, and the cap IS the measurement)' },
  { shape: 'vec-element-string-field', kind: 'linear', n: 100000, expect: 'freed', tracks: 'todo-01M9DP329TSR47774KTHMEH8XF + todo-01M9DKM5RQN10T52TCQ9BRT9VG', src: 'examples/leak/vec_element_string_field.ruu', args: (k) => [String(k)], answerLines: (k) => [`done vec-element-string-field ${k} acc ${stringLenSum(k)}`], what: 'FREED, and it was 1.00 block / 32 B per iteration: a Vec<Tag> element\'s HEAP string field was never freed. Three things had to be true, and the row named one of them wrongly. ownedFieldsOfType did NOT judge a string field unowned and say no - the prim/enum continue matched it first, because a string field\'s own type is k:\'prim\', so the function returned null without ever looking at one; the string test had to move above that continue before any plan existed. The push proof then refused the field value because freshStringValue was asked about the expression that IS the transfer, so the proved expression is now exempt by node identity and any other mention of the same local still refuses. And the element-FIELD free had to beat the plain element free, or the element blocks were freed and every string under them left behind. Measured on the tree that fixed it, LD_PRELOAD counter: 7 blocks / 4,226 B at n=2000 and 7 / 4,226 at n=4000, flat, against 2,007 / 68,226 and 4,007 / 132,226 before. Control holders.ruu literal mode 8 blocks / 4,234 B flat. This row and field-read-binding are one defect through two routes' },
  { shape: 'enum-payload-push', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1, floor: 16, ceilBlocks: 1.5, ceil: 24, src: 'examples/leak/enum_payload_push.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done enum-push ${k} ${k}`, what: 'PUSHING AN ENUM PAYLOAD INTO A VEC RETAINS ONE BLOCK PER PUSH: the shape of every list of variants in the language. Measured with the LD_PRELOAD exact counter at n=200 and n=2,000 - 207 blocks / 7,424 B / 613 allocations and 2,007 / 36,226 / 6,013 - which is 1.00 block and 16 B per push, with three allocations an iteration and one retained. The fixture is the smallest thing that shows it: enum V { A(int64), B }, a fresh var v: Vec<V> = Vec::new(), v.push(V::A(i)), v.len(). Floor 1 / 16 pins the leak; CEILING 1.5 / 24 is the other direction, so a regression that starts retaining the payload twice breaches instead of drifting. Both directions are proved by moving one number in a throwaway worktree. FLOOR 16 IS THE MEASURED RATE AND SITTING ON IT IS INTENDED RATHER THAN TOLERATED: these are exact block counts, not a noisy sample, so a floor set at the measurement means any improvement is announced as a stale declaration instead of being absorbed, and a drift of half a byte is a change and not noise.' },
  { shape: 'parse-int-result', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1, floor: 2, ceilBlocks: 1.5, ceil: 6, src: 'examples/leak/parse_int_result.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done parse-int ${k} ${k * 42}`, what: 'MOVED 2 JAN WITH THE MARKING TABLES (compiler/backend/llvm.js FRESH_RESULT_NATIVES): string::parse_int is marked fresh now, so one of the two blocks this row used to retain is freed at the call site - 2.00 blocks / 19.00 B a call before, 1.00 block / 3.00 B after, floor 19 -> 2 and ceil 28 -> 6 in the same commit. THE HALF THAT REMAINS IS THE ROW\'S ORIGINAL FINDING, and the sharper half is the allocation count: at n=200 and n=2,000 the counter reads 407 blocks / 8,024 B / 413 allocations and 4,007 / 42,226 / 4,013, which is 2.00 blocks and 19 B per call with TWO allocations a call and both retained - so this is not a share of a bigger number, every allocation parse_int makes stays. parse_int is the shape of every config read in the language. Floor 2 / 19 pins it; CEILING 3 / 28 catches a regression that retains a third block rather than letting it drift. Both directions proved by moving one number in a throwaway worktree. FLOOR 19 IS THE MEASURED RATE AND SITTING ON IT IS INTENDED RATHER THAN TOLERATED: these are exact block counts, not a noisy sample, so a floor set at the measurement means any improvement is announced as a stale declaration instead of being absorbed, and a drift of half a byte is a change and not noise.' },
  { shape: 'callee-local-string', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 0.9, floor: 5, tracks: 'todo-01M9DP329TSR47774KTHMEH8XF + todo-01M9DKM5RQN10T52TCQ9BRT9VG', src: 'examples/leak/callee_local_string.ruu', args: (k) => [String(k)], answerNone: echoOnly, what: 'TWO CAUSES IN ONE SHAPE, so two owners and three commits. The callee builds a string local and REASSIGNS it (`var s: string = "x"; s = to_string(100000 + (i % 900000)); return string::byte_len(s)`), then reads it through byte_len. It goes flat only when all three land: #139 (the return veto) and the byte_len whitelist (the reader) are the string item todo-01M9DP329TSR47774KTHMEH8XF, and #88 fix/string-reassign-free 63f2d9a3 (the reassignment into an existing local) is todo-01M9DKM5RQN10T52TCQ9BRT9VG. Measured by the compiler lane: assignment + byte_len reads 1 block / 5 B a call before AND after the whitelist fix, and assignment + len the same, so the residual here is the assignment and not the reader. Measured here: 1 block / 7 B per iteration, payload fixed at six digits; the site counter reads 0, so this is the class only the malloc counter can see. Declared against one item it would read as a failed fix twice' },
  // DECIMALS, THE MONEY TYPE, HAD NO ROW HERE AT ALL. Every row above measures a string, a bytes, a
  // Vec, a struct field or a Result; not one of them evaluates a decimal. So both decimal defects
  // found on 30 December were invisible to this gate: the double free of a native's result, which
  // aborted the program, and the blocks a loop retained per decimal, which is money arithmetic in a
  // loop - the shape a shop total or a salary line actually has. These six are the minimum that
  // covers both, and each asserts its ANSWER as well as its rate, because a compiler that dropped the
  // push, folded the clear or returned the wrong decimal would read flat here and print the wrong
  // line, and two of these shapes are ones whose answer can be right while the memory is not.
  //
  // THERE ARE TWO DECIMAL LEAKS HERE AND THEY ARE NOT THE SAME ONE.
  //   (1) A DECIMAL LITERAL WAS ALLOCATED PER EVALUATION AND NEVER FREED. The literal hoist removes
  //       it: decimal_clear.ruu drops 8,000 blocks over 2,000 iterations, exactly the four literals
  //       it evaluates each pass, while its cleared-versus-control difference stays 4,000 blocks on
  //       both trees. That measurement is what it says it is.
  //   (2) A DECIMAL VALUE MATERIALISED AT A CALL SITE OR STORED INTO A FIELD. This one is still open
  //       on its own row: a computed decimal passed to a native reads 3.00 blocks / 96.00 B an
  //       iteration against 2.00 / 64.00 for the same value into a local - the extra block is the
  //       literal, the remainder is the value with no owner.
  // The fixtures below were written to separate them, and the separation cost a second pass: the
  // obvious fixture passes literals to the native, which measures the literals. Where the boundary
  // falls depends on where the operand comes from, and the rows say which side each one is on. A
  // reader who takes "it was never a literal" away from this will not look for the literal cost
  // again; a reader who takes only the literal story will not know that handing a computed decimal
  // to a native still leaks.
  { shape: 'decimal-literal-loop', expect: 'freed', n: 100000, src: 'examples/leak/decimal_literal_loop.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done decimal-literal-loop ${k} ${k}`, what: 'THE CONTROL: a decimal literal pushed into a fresh Vec and cleared, every iteration. Flat on BOTH trees, 7 blocks / 4,230 B at n=100,000 with 200,013 allocations before the hoist and after it - which is the finding, because the obvious guess was that this was the leaking shape and it never was. Answer asserted: a compiler that dropped the push would read flat and print the wrong count' },
  { shape: 'decimal-literal-arg', expect: 'freed', n: 100000, src: 'examples/leak/decimal_literal_arg.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done decimal-literal-arg ${k} 0`, what: 'leak one, as a rate: a decimal literal passed to math::decimal_add and the result dropped. 2.00 blocks / 64.00 B an iteration on 28815d17 with three allocations a call, 0.00 / 0.00 with one allocation a call on the hoisted tree - the two retained blocks are the two literal arguments, which is what the hoist fixes. Answer asserted because the arithmetic can be wrong while the memory is right' },
  { shape: 'decimal-native-loop', expect: 'freed', n: 100000, src: 'examples/leak/decimal_native_loop.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done decimal-native-loop ${k} 0`, what: 'the same call with no literal written inside the loop: the operand is a decimal local bound from a literal before it. On 28815d17 this read 2.00 blocks / 64.00 B an iteration (4,007 blocks / 132,226 B at n=2,000, 8,007 / 260,226 at 4,000) and on the hoisted tree 7 blocks / 4,226 B flat. IT IS LEAK ONE REACHED THROUGH A BINDING, NOT A SECOND LEAK: the same loop with the operand parsed from an argument at runtime is flat on BOTH trees (decimal_runtime_operand.ruu, 11 blocks / 4,282 B at n=2,000 and 4,000 either side), so the two blocks this row removed were the literal, re-materialised per use before the hoist. The still-open argument-temporary row is a different construction and this row does not stand in for it' },
  { shape: 'decimal-runtime-operand', expect: 'freed', n: 100000, src: 'examples/leak/decimal_runtime_operand.ruu', args: (k) => ['2.5', String(k)], ranAnswer: (k) => `done decimal-runtime-operand ${k} 0`, what: 'THE CONTROL THAT SEPARATES A LEAK FROM A FOLD: the same loop as decimal-native-loop, with the operand parsed from an argument at runtime so nothing in it can fold. 11 blocks / 4,282 B at n=2,000 and at 4,000, flat, IDENTICAL on 28815d17 and on the hoisted tree - which is what says the 2.00 blocks an iteration its pair reads before the hoist was the literal and not the call. A row like this is the difference between a number that moved and a mechanism that is understood' },
  { shape: 'decimal-result-in-arg', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1, floor: 32, ceilBlocks: 1.5, ceil: 40, src: 'examples/leak/decimal_result_in_arg.ruu', args: (k) => ['2.5', String(k)], ranAnswer: (k) => `done decimal-result-in-arg ${k} ${2 * k}`, what: 'A NATIVE DECIMAL RESULT IN ARGUMENT POSITION IS NEVER FREED: the block math::decimal_mul hands back, passed straight into math::decimal_scale, costs 1.00 block / 32.00 B a call (2,011 blocks / 68,282 B at n=2,000, 4,011 / 132,282 at 4,000, 2,018 and 4,018 allocations). THE OPERANDS ARE PARSED FROM AN ARGUMENT so nothing can fold, which is the rule this row taught: math::decimal_scale(math::min_decimal(2.5d, 4.0d)) reads 13 allocations at n=2,000 and at 4,000 - the call never happens - so a literal-operand ownership row can read clean about a shape that is not running. Its pair decimal-result-bound binds the same result to a local with the same operands and reads 11 blocks flat with the same answer, so the sentence is about where the RESULT goes. Answer asserted: acc is 2n' },
  { shape: 'decimal-result-bound', expect: 'freed', n: 100000, src: 'examples/leak/decimal_result_bound.ruu', args: (k) => ['2.5', String(k)], ranAnswer: (k) => `done decimal-result-bound ${k} ${2 * k}`, what: 'THE CONTROL for decimal-result-in-arg, with the same unfoldable operands: the same call, its result bound to a local and then passed on, reads 11 blocks / 4,282 B flat at n=2,000 and 4,000 with the same answer. Without this row the leak beside it could be read as a statement about decimal_mul rather than about the position of its result' },
  { shape: 'decimal-vec-clear', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1, floor: 32, ceilBlocks: 1.5, ceil: 40, src: 'examples/leak/decimal_vec_clear.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done decimal-vec-clear ${k} 0`, what: 'clear() FREES THE ELEMENTS AND ONE BLOCK AN ITERATION REMAINS, and the block is the NEGATIVE LITERAL ARGUMENT, not the vec buffer and not the elements: the same fixture with two decimal_mul(1.5d, 2.25d) pushes reads 7 blocks flat, the same fixture with a single decimal_mul(-1.5d, 2.25d) reads 1.00 block / 32.00 B an iteration, and v.push(-1.5d) on its own is flat. 100,007 blocks / 3,204,230 B at n=100,000 against 200,007 / 6,404,230 at 200,000. Floor 1/32 pins it, ceiling 1.5/40 catches a return of the 5.00 the pre-hoist tree read' },
  { shape: 'decimal-field-store', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1, floor: 32, ceilBlocks: 1.5, ceil: 40, src: 'examples/leak/decimal_field_store.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done decimal-field-store ${k} 0`, what: 'A DECIMAL STORED IN A STRUCT FIELD AND DROPPED WITH THE STRUCT IS NEVER FREED, and this is not the argument-position leak: binding the call to a local first and then storing the local reads the same 1.00 block / 32.00 B an iteration, so the position of the result makes no difference here and the field itself is what stays. 100,007 blocks / 3,204,230 B at n=100,000, 200,007 / 6,404,230 at 200,000, against 3.00 / 96.00 on 28815d17. Floor 1/32, ceiling 1.5/40' },
  { shape: 'decimal-literal-held', expect: 'leak', kind: 'bounded', capBytes: 4242, atN: 10000, src: 'examples/leak/decimal_literal_held.ruu', args: (k) => [String(k)], ranAnswer: (k) => `done decimal-literal-held ${k} 0`, what: 'a decimal literal built once and held for the program: the one-time allocation every rate here is blind to. 4,242 B at n=10,000 through this gate (4,228 B when the same fixture is run by hand with an unpadded argument, so the cap is the number this gate measures rather than the hand run), and the cap IS that measurement. On 28815d17 the same program read 324,242 B, so this row is the hoist seen as a total instead of a rate' },
  // CLOSED 1 Jan: the local half of 86be7e27 is fixed (llvm copies a place stored into a local this
  // block owns, and the local owns the copy). The row keeps its declared answer because a counter
  // cannot see this class - the block really was freed while the print read it - and it is now FLAT
  // and right rather than green and wrong.
  { shape: 'local-store-after-clear', expect: 'freed', n: 100000, src: 'examples/leak/local_store_after_clear.ruu', args: (k) => [String(k)], answerLines: (k) => ['kept=[v=9]', `done local-store-after-clear ${k}`], what: 'THE LOCAL HALF OF 86be7e27, CLOSED. The store `kept = xs[0]` took the element pointer because the destination slot has no depth, clear() then freed the block, and the print read it: the counter read FLAT at 7 blocks / 4,226 B at n=1,000 and n=2,000, so every count-based judgement called this clean while the value was garbage. The store now copies, the slot owns the copy, and the row is 0 blocks / 0 B per call with the answer right. It went stale the moment the value was right, which is what the declaration was for' },
  // THE MAP ARENA CHUNK: A STEP, NOT A SLOPE, AND THE FIVE ROWS THAT MAKE IT ONE.
  // pm_node bump-allocates from a static chunk of 32,768 nodes, one ruu_rt_alloc of 1,572,864 B per
  // chunk, and nothing ever frees a node or a chunk. Every rate in this table is blind to it: at
  // 66,000 inserts the whole cost is three chunks and the per-iteration rate between n and 2n is
  // 0.00 / 0.00, because both sizes sit inside the same chunk. So the mechanism is pinned the only way
  // a step can be pinned - a declared TOTAL at a named n - and the five rows are chosen so that the
  // boundary, the plateau, the repeat and the cause are each a row rather than a sentence:
  //   32,768  10 blocks / 1,642,650 B   the last n that has ONE chunk
  //   32,769  11 / 3,215,514            the first n that has TWO: the edge is the node count itself
  //   40,000  11 / 3,215,514            7,231 inserts later, the same bytes: a step and not a slope
  //   66,000  12 / 4,788,378            THREE chunks: the period repeats at the second crossing
  //   66,000  10 / 1,642,650            the alias arm, constant value: the fresh path is the cause
  // The three fresh-path totals differ by exactly 1,572,864 B from one another, which is the chunk, and
  // the alias row at the largest n equals the below-edge row, which is the base plus one chunk.
  // THE FIGURES ARE THE RUNNER'S, NOT A HAND RUN'S. tools/leak-check.mjs pads a numeric argument to a
  // constant width (argsFor/padArg), and the padded string costs 14 B more than the plain one, so the
  // same fixture run by hand reads 1,642,636 / 3,215,500 / 4,788,364 and the tool reads the numbers
  // above. The row pins what the tool reads, because the tool is what the gate judges; a change to the
  // padding moves every total in this family by the same few bytes and reds these rows with their own
  // numbers in the message, which is the behaviour wanted and not an accident to be smoothed over.
  // THE BAND IS 2,000 B WIDE AND THAT IS NOT SLACK IN THE DIRECTION THAT MATTERS. The exact total moves
  // by tens of bytes between environments - 1,642,634 in one worktree, 1,642,636 in a hand run,
  // 1,642,650 through the tool in another - because the program's own argv allocation is not the same
  // everywhere. Pinning one of those numbers would red on the next machine for a reason that has nothing
  // to do with the chunk, so each row declares floor = measurement - 1,000 B and cap = measurement +
  // 1,000 B. The smallest thing these rows exist to catch is a 1,572,864 B chunk, which is 1,500 times
  // the band, so a band this wide cannot hide one, cannot hide a boundary that moved (that costs a whole
  // chunk) and cannot hide the chunk being freed. What it does buy is a row that means the same thing on
  // the next machine. Both sides are declared, so a total that moves DOWN reds as loudly as one that
  // moves up - which is what a step needs in a table built for slopes: a floor and a cap on a TOTAL, the
  // way floor and ceil hold a rate.
  { shape: 'map-arena-chunk-edge-below', kind: 'bounded', n: 32768, expect: 'leak', floorBytes: 1641650, capBytes: 1643650, src: 'examples/leak/map_newval.ruu', args: (k) => [String(k)], answerLines: (k) => [`len 1 last ${k - 1}`, `done map-newval ${k}`], what: 'THE LAST INSERT COUNT THAT HAS ONE CHUNK: a Map set with a changing value takes the fresh path every call, so every call takes a node, and at 32,768 nodes the arena still holds its first 1,572,864 B chunk. 10 blocks / 1,642,650 B, measured on f454d766 with the live counter and stable over three runs. It is a row rather than a comment because the pair with the row above the edge is the only thing that pins the boundary to the node count: a boundary that moved down would red this total, and one that moved up would red the row at 32,769. The declared answer is len 1 and last 32767, which says the loop ran every insert and the map kept the last value it was given' },
  { shape: 'map-arena-chunk-edge-above', kind: 'bounded', n: 32769, expect: 'leak', floorBytes: 3214514, capBytes: 3216514, src: 'examples/leak/map_newval.ruu', args: (k) => [String(k)], answerLines: (k) => [`len 1 last ${k - 1}`, `done map-newval ${k}`], what: 'ONE INSERT PAST THE EDGE, AND THE SECOND CHUNK: 11 blocks / 3,215,514 B at 32,769, which is the row below it plus exactly 1,572,864 B. The pair is the measurement of the period - one node over 32,768 takes a whole chunk, and 32,768 itself does not - so "one chunk per 32,768 nodes" is asserted here rather than described. The alias control at 66,000 reads this row minus one chunk, which is what says the chunk comes from the fresh path and not from the loop' },
  { shape: 'map-arena-chunk-plateau', kind: 'bounded', n: 40000, expect: 'leak', floorBytes: 3214514, capBytes: 3216514, src: 'examples/leak/map_newval.ruu', args: (k) => [String(k)], answerLines: (k) => [`len 1 last ${k - 1}`, `done map-newval ${k}`], what: 'THE PLATEAU, AND THE ROW THAT SAYS THE COST IS A STEP: 7,231 inserts past the row at 32,769, the same 11 blocks / 3,215,514 B. A slope would put about 11 MB between them at the per-insert rate the first version of this fixture read; a step puts nothing, and this row is where a reader can see that without trusting the arithmetic. It is also the row that would have caught the fixture mistake: the first version of map_newval.ruu read the value back inside the loop, which allocates 8 B a call for the clone, and this plateau then read 56,000 B higher than the row below it' },
  { shape: 'map-arena-chunk-third', kind: 'bounded', n: 66000, expect: 'leak', floorBytes: 4787378, capBytes: 4789378, src: 'examples/leak/map_newval.ruu', args: (k) => [String(k)], answerLines: (k) => [`len 1 last ${k - 1}`, `done map-newval ${k}`], what: 'THE THIRD CHUNK, WHICH IS THE PERIOD REPEATING: 12 blocks / 4,788,378 B at 66,000 inserts, one chunk more than the plateau and two more than the below-edge row. A period that changed at the second crossing would move this total - a 40,000-node period would leave 66,000 still inside two chunks - so the row pins the repeat and not only the first edge. 4,788,378 B is the largest single total this table declares, and it is a leak nobody can see as a rate: between 66,000 and 132,000 the counter reads 0.00 / 0.00 a pass until the next boundary' },
  { shape: 'map-arena-alias-arm', kind: 'bounded', n: 66000, expect: 'leak', floorBytes: 1641650, capBytes: 1643650, src: 'examples/leak/map_sameval.ruu', args: (k) => [String(k)], answerLines: (k) => ['len 1 last 7', `done map-sameval ${k}`], what: 'THE CONTROL, AND THE HALF THAT MAKES THE CHUNK TRUSTWORTHY: the same call shape, the same loop, the same key, with the value held CONSTANT so pm_put2 hands the root back instead of taking the fresh path. 66,000 inserts read 10 blocks / 1,642,650 B - the below-edge total, one chunk - against 12 / 4,788,378 for the fresh path at the same n. So the 3,145,728 B between them is the fresh path taking nodes, and not the loop, the key or the map itself. It is a declared total rather than a freed row because a freed row is judged by the n/2n pair, and the guard that stops a freed row being green on a fixture that builds nothing would call this vacuous - allocating nothing is the point' },
  // THE MARKED-NATIVE GRANT, AS A ROW, because 117 table entries changed what the compiler frees and a
  // table is not a measurement. Two natives whose every return builds a Result block - string::parse_int
  // and math::div_floor - called in a loop with a changing value. Measured on f454d766 with the tables as
  // they were: 4.00 blocks / 42.00 B a call. With both marked: 2.00 / 10.00. The 2.00 / 32.00 that went
  // is the two Result wrappers, which is the leak the table closes.
  // THE REMAINING 2.00 / 10.00 IS MEASURED AND NOT EXPLAINED, and it is declared rather than excused: a
  // control that runs only the fixture's own to_string is flat at 6 blocks / 4,210 B at n=2,000 and 4,000,
  // so the residual belongs to the native call and not to the loop - 1 block / 5 B per call, which is not
  // the size of a Result block and which I cannot name a mechanism for. A row that pinned 0.00 here would
  // be pinning a claim this measurement does not support.
  { shape: 'native-result-freed', kind: 'linear', n: 100000, expect: 'leak', floorBlocks: 1.8, floor: 12, ceilBlocks: 2.4, ceil: 16, src: 'examples/leak/native_result_freed.ruu', args: (k) => [String(k)], answerLines: (k) => [`acc ${nativeResultAcc(k)}`, `done native-result ${k}`], what: 'TWO MARKED NATIVES AND WHAT MARKING THEM FREED: string::parse_int and math::div_floor called with a value that changes every pass read 4.00 blocks / 42.00 B a call with the ownership tables as they were on f454d766 and 2.00 / 10.00 with both natives marked - the 2.00 / 32.00 that went is the two Result wrappers. The residual 2.00 / 10.00 is 1 block / 5 B a call, measured and not explained: a control that runs only to_string is flat at 6 blocks / 4,210 B at n=2,000 and 4,000, so it belongs to the native call, and the row declares it rather than pinning a zero this measurement does not support' },
  // THE THIRD FIXTURE OF THE MAP-ARENA FAMILY, AND THE ONLY ONE THAT ASSERTS A VALUE. The other two pin
  // what the arena allocates; this one reads map_len back through a clone on every pass and accumulates
  // it, so an arena that loses a node or counts one twice prints a WRONG TOTAL while the counter reads
  // exactly what it read before - a wrong value is invisible to every byte judgement in this table.
  // Measured on f454d766: 9 blocks / 1,642,618 B at n=2,000 and at 4,000, flat, with acc = n, len 1 and
  // last = n-1 printed at both. It is a declared total rather than a freed row for the reason the alias
  // arm is: the pair is flat because the fixture allocates nothing per pass (21 allocations in the whole
  // run), and a freed row's guard would call that vacuous.
  { shape: 'map-arena-len-value', kind: 'bounded', n: 4000, expect: 'leak', floorBytes: 1641618, capBytes: 1643618, src: 'examples/leak/map_acc.ruu', args: (k) => [String(k)], answerLines: (k) => [`acc ${k} len 1 last ${k - 1}`, `done map-acc ${k}`], what: 'THE VALUE THE ARENA HAS TO KEEP RIGHT: map_len read through a clone every pass, accumulated, with the stored value read back once at the end - acc = n, len 1, last = n-1, at n=2,000 and n=4,000, against 9 blocks / 1,642,618 B at both. A broken arena prints a wrong total here while the counter is unchanged, which is the class no byte judgement in this table can see; the row exists for the value, and the declared answer is the assertion' },
];
