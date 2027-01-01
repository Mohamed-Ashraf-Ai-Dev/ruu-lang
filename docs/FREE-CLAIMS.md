# The free claims in `compiler/backend/llvm.js`

A comment that says a block is freed is a claim about ownership. The expensive ones are the ones
that do not say **which path** they describe: the comment above `core::ok` said "a value dropped at
the end of a statement is freed instead of stranded", it was true of a let binding, and it was read
as a statement about every path - so a Result in a loop leaked 1.00 block / 16.0 B a call for as long
as nobody asked the question. This file asks it of every such line.

**Line numbers: tree 2894b4a0** (`2894b4a02d8abba08f617e9511d2a22f9fdefbeb`), `compiler/backend/llvm.js`,
26264 lines. Every line number below is a line on THAT tree, not on the tree you are reading. The map
keys on the sentence, so a stale number is a reading aid and not an identity - and the count below is
re-derived per tree rather than carried.

## How to re-enumerate, and why the count is not the 83 in 305df60f

The set is produced by `tools/free-claims.mjs`, which is in this commit. Its predicate is one
regular expression over `//` comment lines, printed by `node tools/free-claims.mjs --print-predicate`.
On tree 2894b4a0 it yielded **111 candidate lines**. On 1d10fb15c (`1d10fb15c55ebc88d53a2d82e193c2d88ff85e31`)
it yields **129**, and **128** after the change that deleted `onlyFieldReads` - that comment carried one
matching line, and the entry that keyed on it went with it.

AND THE MAP DOES NOT CHECK CLEAN ON THIS TREE, which is stated here rather than discovered:
`node tools/free-claims.mjs --check docs/FREE-CLAIMS.md` on 1d10fb15c reports
`FAIL: 128 candidates, 110 judged, 126 unjudged, 108 stale`. The stale ones are not a regression from
this change - the map was written at 2894b4a0 and every line number moved since - but a reader who runs
the check deserves to know before they conclude the map is maintained. Re-keying it is its own piece of
work and is not attempted here.

AN ENTRY KEYED ON COMMENT TEXT FAILS OPEN. The map's identity is a sentence, and another change can
delete the sentence: when that happened here the entry did not go red, it simply stopped referring to
anything, and the only reason it was noticed is that the same change was reading this file. A map whose
key can be deleted by the thing it describes needs either a check that every key still resolves on the
tree, or a key that cannot vanish. `tools/free-claims.mjs` has `--print-predicate` and no write mode, so
this file is maintained by hand; that is its own defect and it is recorded rather than fixed here.

The 83 quoted in 305df60f's commit message came from an ad-hoc grep whose exact pattern was not
recorded, and it cannot be reproduced: the comment lines matching "the word free" number 256, the
loosest claim-shaped pattern 284, and the strictest one 76. The number in the map is the one the
shipped script prints, so it can be re-derived by anyone; the 83 is a number nobody can re-run.

Two of the eleven lines that message cites do not resolve at the line it gives, and three more are
off by five (the phrase sits five lines earlier in the same comment block). This file locates every
claim by its **text** and prints the line it is on. That is the general lesson and it is why the map
keys on the sentence, not the number.

## What the four labels mean

- **SOUND** - the sentence is true of the path it names, and the code directly under it implements
  that path. A reader who takes it at face value about *that path* is not misled.
- **WRONG** - the code does not do what the sentence says, or the sentence describes a path the code
  does not take.
- **UNKNOWN-WITH-A-REASON** - the sentence is a universal ("every exit", "never", "always") that the
  code does not establish and no fixture in the tree decides. The reason names the program that
  would decide it. A claim nobody can decide is a claim that will rot.
- **NOT-A-CLAIM** - the grep caught the word and the sentence is not about an owned block.

**Every verdict here is CODE-READ, not measured.** None of them was decided by running a program
except where a fixture or a gate row is named in the reason, and where a number appears in a claim
the reason says whether it names a fixture path that can re-run it.

## The counts

| label | count |
| --- | --- |
| SOUND | 99 |
| WRONG | 2 |
| UNKNOWN-WITH-A-REASON | 9 |
| NOT-A-CLAIM | 1 |
| **total candidates** | **111** |

The number that matters is **9 UNKNOWN**: those are the claims that are still
unfalsifiable, and each one carries the fixture that would settle it.

## The two conditions this map is held to

1. **A claim that cannot fail is not a claim.** A row here has to name something that would go red
   if the sentence stopped being true. Where it cannot, the row says so and is UNKNOWN rather than
   SOUND - a verdict of SOUND on an unfalsifiable sentence is the defect this file exists to find.
2. **A red-before is not a red-before until the mutation is checked for having landed.** In the net
   lane, `git stash` after the commit already existed stashed nothing, the "red" run came back
   green, and the green was read as a pass until it was checked. Any fixture added to settle an
   UNKNOWN owes the same check: prove the mutation moved the number before believing the red.

## The eleven named in 305df60f, core::ok first

- **L12367 WRONG** - the expression-statement path (a call result dropped at the end of a statement), plus the let-binding path it was read as covering
  claim: "instead of cloning it, and a value dropped at the end of a statement is freed instead of"
  only path? NO. On 2894b4a0 a loop calling core::ok still reads 1.00 block / 16.0 B a call (0009's measurement, reproduced there); the sentence is true of the let binding only. Fixed for aggregate call returns by 0009, which is LOCAL STACK ONLY and not on main.
- **L2391 SOUND** - the block that binds a call result
  claim: "Site 2: a struct value that arrives as a call result, freed at the end of the block that binds"
  only path? NO. Names its path ("the end of the block that binds it") and states the proof freshStructReturn requires. Silent about a call result consumed by `match`, which still reads 1.00 block / 16.0 B (gate row result-call-match).
- **L3077 SOUND** - the binding that takes a deep-cloned aggregate return
  claim: "on an aliased aggregate). That copy belongs to the caller, so a binding that takes it releases it"
  only path? NO. Scoped to "a binding that takes it"; the copy is made by retValue's maybeClone. Silent about a copy taken by a call argument, which 0009's message names as the same shape.
- **L6636 SOUND** - the description of freshStructReturn
  claim: "(site 2: a struct returned by a call is freed only when every return is a fresh literal)."
  only path? NO. Accurate, and the sentence itself is why a call returning core::ok(..) fell through: the rule wanted a literal, and core::ok builds its wrapper with a runtime call.
- **L6560 UNKNOWN** - a by-value struct parameter the callee only reads fields of
  claim: "copy (by-value arguments are copied), so the callee owns that block and frees it on every"
  only path? NO. "frees it on every exit" is the universal that bit this file before (a `?` that leaves early). dropStructParams is applied by emitExitFrees; no fixture in the tree has a struct param plus an early `?` exit. The program that would decide it: a callee taking a by-value struct, reading one field, then `?` on a Result in its body.
- **L6574 UNKNOWN** - the onlyFieldReadsOrDroppedArg guard on a by-value struct param
  claim: "measured to leak (probe h5): inner frees the copy, nobody frees the original."
  only path? NO. Cites "probe h5" and a measurement; grep -rlF 'probe h5' tests examples tools returns nothing, so the number cannot be re-run and the claim cannot fail.
- **L6582 SOUND** - a string parameter the callee never keeps
  claim: "A string parameter this callee never keeps: the caller owns the block and frees it at the end"
  only path? NO. Scoped: stringParamNotKept decides it and the caller's own scope-end free is the one that runs. A string literal passed as that argument is the case it does not mention, and the caller does not free static bytes.
- **L11211 SOUND** - a scalar field read taken straight off a call result
  claim: "A FIELD READ TAKEN STRAIGHT OFF A CALL RESULT frees the block the callee returned: it is a"
  only path? NO. The restriction to a scalar field is stated in the sentence below it; the block is freed only under freshStructReturn. Fixture: tests/field-read-on-call-result/field.ruu.
- **L11432 SOUND** - the `?` on a Result, reading the payload out of the wrapper
  claim: "The wrapper has done its job once the payload is read. It is freed only when it is provably"
  only path? NO. Guarded by v.fresh exactly as the sentence says; the wrapper from elsewhere keeps its owner.
- **L12827 SOUND** - a native in STRING_VALUE_READS given a fresh string or bytes argument
  claim: "block, so a block built for this argument is freed once the call returns. STRING_VALUE_READS"
  only path? NO. Scoped to the list by name, and the code frees only under STRING_VALUE_READS.has(t.fn) and v.fresh.
- **L10740 WRONG** - the Result temporary a match on a call builds
  claim: "freed at the join. This is the shape the Arabic redraw page is made of - `match"
  only path? NO. "built by a call ... freed at the join" was false for a Result built by core::ok(..): isFreshResultCall answered false because the AST call node has no type at that pass, so the wrapper was never freed (0010's measurement). Fixed by 0010, LOCAL STACK ONLY, not on main.
- **L827 SOUND** - a by-value Vec argument that is itself a passthrough call on the local
  claim: "A by-value Vec argument the callee does NOT hand back - it frees it - when that argument is"
  only path? NO. Carries its reproducer (show(cps_of(x)) double free) and tests/passthru-local/passthru_local.ruu exists.
- **L1849 UNKNOWN** - a passthrough callee as seen by the local's escape analysis
  claim: "A passthrough callee gives the block back unchanged and never frees the parameter, so the"
  only path? NO. "never frees the parameter" is a universal decided by passthroughArg's shape test over the body; a callee that frees on one branch only is not excluded by any fixture (tests/vec_drop_params.test.js hostile-call-sites is the nearest).
- **L859 SOUND** - a by-value mention of the local at a call site
  claim: "frees it - so any other by-value mention still vetoes the free."
  only path? NO. Scoped: only a passthrough keeps the free, every other by-value mention vetoes, and the code counts both.
- **L833 SOUND** - the decision source for the two levels above
  claim: "set: that set is empty when this analysis runs, and the callee's IR still frees the parameter."
  only path? NO. True and load-bearing: the set really is empty at this pass, which is why the answer is read from the bodies.
- **L2199 SOUND** - the guard against freeing a tuple field twice
  claim: "The struct must not free the field either, or the block is freed twice."
  only path? NO. The two checks below are exactly the two the sentence names.
- **L1170 SOUND** - a closure stored into a struct literal as an escape of the frame
  claim: "struct holds the environment, and the field walk frees it. Without this the closure is recorded"
  only path? NO. The StructLit branch below is the sentence's implementation.

## On a Result, optional, enum or call-result path

- **L8978 SOUND** - a local bound directly to Result::Ok/Err
  claim: "the 16-byte block the constructor allocated, and frees it at the end of the block when"
  only path? NO. isResultCtorCall and onlyResultReads are right below.
- **L8997 SOUND** - the box of any enum local
  claim: "the block's end frees it."
  only path? NO. The onlyResultReads gate below is the sentence, and it says what it does not free (the payload).
- **L10745 SOUND** - the slot that makes the arm-return free reachable
  claim: "a return from inside an arm releases it (emitExitFrees) and a fall-through releases it at the"
  only path? NO. The tmpName slot below is the sentence.
- **L10856 SOUND** - the temporary freed at the join when an arm falls through
  claim: "The temporary is freed here when an arm falls through, and by the exit frees when an arm"
  only path? NO. The !this.terminated guard below is the sentence.
- **L9682 SOUND** - the callee's block taken even when a field is not the callee's
  claim: "block. No free is registered here either - the block is freed where it is handed on,"
  only path? NO. The alternatives below are exactly the sentence; "8.00 B either way" names no fixture.
- **L9764 SOUND** - a closure the callee built and handed to the caller
  claim: "closure it built (freshClosureEnvReturn), so this binding is the one that frees it. The"
  only path? NO. freshClosureEnvReturn is the proof, applied below.
- **L8720 SOUND** - a let bound to a call whose callee hands back a Vec it built
  claim: "so it is freed at the block's end under the same reads-only rule as a fresh local."
  only path? NO. freshVecReturn is the proof named, and the gate on it is right below.

## Everything else, in line order

- **L229 SOUND** - the vecOfScalar whitelist a scope-end Vec free is granted through
  claim: "A Vec whose block can be freed at scope end. Scalar elements live inside the element buffer, and"
  only path? NO. Names its own limit (a string pushed fresh still leaks) and why nested Vecs are excluded.
- **L251 SOUND** - the element walk for a Vec of scalar-or-string structs
  claim: "but the element walk does not touch it - it frees the element block and nothing else - so a string"
  only path? NO. Says exactly what the walk touches and that an owned string field is left live: the safe direction.
- **L541 SOUND** - an index read of a local Vec
  claim: "v[i]: an element read. The Vec frees its slots at its own block end, after this read, so the"
  only path? NO. Bound read vetoes in the code below (boundInits).
- **L824 SOUND** - a borrow handed to a callee that keeps nothing of that parameter
  claim: "call, so the local still owns its buffer and can be freed at the block's end. A borrow the"
  only path? NO. The veto on any other escape is the next sentence and the next branch.
- **L1171 SOUND** - the consequence of missing the escape (env freed with no cell count)
  claim: "as neither escaping nor frame-owned, so the environment is freed with no cell count and the"
  only path? NO. Same block as L1170; the sentence explains the branch below it.
- **L1228 SOUND** - the agreement between the emitter's veto and the drop analysis
  claim: "decide whether the value may be freed at all - so the two can no longer answer differently."
  only path? NO. Both call borrowClearedAt, which is the claim.
- **L1347 SOUND** - a temporary built for a by-value string argument
  claim: "temporary the caller built for that argument can be freed at the call site."
  only path? NO. byValueString is computed below and the walk is type-agnostic as stated.
- **L1405 UNKNOWN** - the string operations that keep nothing of their argument
  claim: "(measured: the vector's drop frees its own copy). The list is closed on purpose - an operation"
  only path? NO. The load-bearing content is "measured: the vector's drop frees its own copy" and no fixture is named anywhere in the tree.
- **L1669 SOUND** - the split between the field-store free and the Vec free path
  claim: "freed by the wrong one."
  only path? NO. A rationale for the veto; the code below keeps the two apart.
- **L1810 SOUND** - the counted capture free the emitter drops
  claim: "the free is flushed. It is counted rather than thrown because these programs run today and turning"
  only path? NO. The harness assertion it promises exists: tests/leak_struct_fields.test.js:265 requires the count to be zero under RUU_LEAK_AUDIT=1. Its 2026-12-08 number names no fixture path, which is recorded in FINDINGS rather than here.
- **L1974 SOUND** - a nested struct field reached through the outer field
  claim: "nested struct field. A nested struct's own fields are freed by the same walk, so the reads that"
  only path? NO. The path array below is the sentence's implementation.
- **L2038 SOUND** - the method set a Vec field may be used through
  claim: "an element somebody else holds must not have its fields freed here."
  only path? NO. Narrower than VEC_METHODS on purpose, as stated, and ELEM_FIELD_METHODS is exactly that set.
- **L2043 SOUND** - the per-push proof for a Vec field's elements
  claim: "else refuses, because an element built somewhere else would have its own fields freed by this"
  only path? NO. fieldElementsBuiltHere implements it; the general form it states is the reason.
- **L2141 SOUND** - a tuple stored into a struct field
  claim: "same block still owns, so the free is safe exactly while two things hold - the struct does not"
  only path? NO. Names its fixture: tests/leak-tuple/tuple_field_escape.ruu, present in the tree.
- **L2264 SOUND** - the stronger proof a Vec-of-structs field needs
  claim: "scalars, because an element built somewhere else would have its fields freed here: the field"
  only path? NO. The elemOwn block below is the sentence's implementation.
- **L2300 SOUND** - a Vec<Vec<>> field freed deeply
  claim: "A `Vec<Vec<...>>` field is freed deeply, which frees every inner block, so a push() into it"
  only path? NO. The narrowed method set below is the sentence's implementation.
- **L2310 SOUND** - an array field freed with the block it sits in
  claim: "So it is freed with the block it sits in, under the same read guard as the FromType variant -"
  only path? NO. The array branch below is the sentence's implementation.
- **L2342 SOUND** - a closure field holding a local this block built
  claim: "environment is a block like any other, but it is freed through the closure's own walk so the"
  only path? NO. The bare-local and unused-name checks below are the sentence's implementation.
- **L2355 SOUND** - a tuple arriving as a path in a struct field
  claim: "as a path is a borrowed pointer into a block a binding still owns, so it is NOT freed here -"
  only path? NO. The TupleLit-only branch below is the sentence's implementation; its cited number (1.00 block at edc66974) names no fixture.
- **L2364 SOUND** - the single predicate behind the string-field veto and free
  claim: "free, so a field can never be freed by a rule that would not have allowed the write."
  only path? NO. assignedOwnedStringField decides both, as stated.
- **L2377 UNKNOWN** - a string field the literal filled from a local this block built
  claim: "frees the field and the row leaks one block a call (measured: 1.00 blocks / 7.00 B an"
  only path? NO. The sentence's content is "the row leaks one block a call (measured: 1.00 blocks / 7.00 B)" and it names no fixture, so the number cannot be re-run.
- **L2437 SOUND** - the depth rule for a string entry in the element table
  claim: "ONLY AT THE TOP LEVEL OF THE ELEMENT. The walk frees the element's own fields and the block of"
  only path? NO. The depth === 0 guard below is the sentence's implementation, and it names the test it broke.
- **L2455 SOUND** - the whole-struct store against the per-field fill flags
  claim: "whole-struct path frees the old struct and the fields it holds, so the per-field fill flags must"
  only path? NO. wholeStructStore is the sentence's implementation.
- **L2534 SOUND** - an array field of a struct from a call result
  claim: "(clone_struct::Shape calls clone_[float64;8] at each array offset). So the field is freed with"
  only path? NO. The same read guard as the literal builder, as stated.
- **L2787 SOUND** - the identity case in the fresh-string-return proof
  claim: "parameter, which the caller still owns, so a caller that frees that result frees its own string -"
  only path? NO. The per-function proof below is the sentence's implementation.
- **L3796 SOUND** - a local bytes block read only through BYTES_PLAIN_READS
  claim: "so a local read only through them may still be freed at scope end."
  only path? NO. The list is right below the sentence.
- **L3800 SOUND** - a local string read only through STRING_VALUE_READS
  claim: "through them, so a local read only through one of these may still be freed at scope end. This is a"
  only path? NO. The list is right below, and the sentence says why it is a list and not a wildcard.
- **L4225 SOUND** - the asymmetry between an unmarked and a wrongly marked fresh native
  claim: "An unmarked fresh native leaks; a wrongly marked one is freed twice, and that asymmetry is why the"
  only path? NO. The derivation it names (compiler/backend/fresh-result-natives.mjs) is in the tree.
- **L4844 SOUND** - the instrument table's own buffer
  claim: "The table frees its own old buffer with the real free, not the wrapped one: the wrapped free reports"
  only path? NO. __real_free is declared and used right below.
- **L4941 SOUND** - the runtime's own C frees
  claim: "The runtime frees blocks inside its own C (a Vec that grows frees its old buffer), so the IR alone"
  only path? NO. __wrap_free is defined right below, which is the sentence.
- **L6583 SOUND** - a string parameter the callee never keeps (the fixed point)
  claim: "of its own body, so nothing here frees it. The set only grows, so the fixed point above"
  only path? NO. Same claim as L6582, and the monotone set below is why it terminates.
- **L6852 UNKNOWN** - the string parameter of an extern "C" callback thunk
  claim: "argument, and is borrowed: valid for the duration of the call, never freed by Ruu)."
  only path? NO. "never freed by Ruu" is a universal about generated thunk bodies; no fixture in the tree passes a string through an extern "C" callback, so nothing decides it.
- **L8148 SOUND** - the depth/sequence pair a scope-end free is ordered by
  claim: "place can be compared with the binding that keeps it: a block frees its bindings in reverse"
  only path? NO. declDepth/declSeq are the sentence's implementation.
- **L8644 SOUND** - the let statements whose string may be freed at block end
  claim: "Marks the `let s = <expr>` statements of one block whose string may be freed when the"
  only path? NO. markFreeLets is the sentence's implementation.
- **L8684 SOUND** - a let bound to a Vec element that borrows the element block
  claim: "pointer stays valid while the binding lives, and the element walk frees the element and its"
  only path? NO. The read-only and not-reassigned proof below is the sentence's implementation.
- **L8749 SOUND** - a Vec of scalar-only structs whose every push is a literal
  claim: "fresh private block, so the elements are freed one by one before the buffer and header."
  only path? NO. The element free ruu_rt_vec_free_elems is selected below.
- **L8795 SOUND** - a closure that is only ever called
  claim: "the cells of the locals it captures can be freed at the block's end. The captures are"
  only path? NO. The capture restriction stated is the one the code applies.
- **L8828 SOUND** - the borrow-cleared fact reaching the struct's fields
  claim: "literal, the block is freed, and the field's block leaks - a partial free that reads like"
  only path? NO. bcLet is threaded into ownedStructFieldFrees right below.
- **L8850 SOUND** - a string part the tuple owns
  claim: "A string part the tuple OWNS is freed with the record. It owns one when the element is a"
  only path? NO. The E0700 argument is stated in full and tuple_string_param is named as its probe (a name, not a path).
- **L8901 SOUND** - a store into a local struct's string field
  claim: "storing into one local struct's field. The replaced block can only be freed when THIS"
  only path? NO. The fill-flag mechanism below is the sentence's implementation; its 1.00 block / 4.56 B number names no fixture path.
- **L8941 SOUND** - a source handed on whose destination is not eligible
  claim: "not eligible keeps no flag at all, so its next store frees nothing - the leak, never"
  only path? NO. The handoff grant below is the sentence's implementation.
- **L9092 SOUND** - a Vec capture freed through the whitelist
  claim: "capture is freed with its value only when the closure reads it through the Vec"
  only path? NO. The cell-only record and the whitelist are both stated, with the leak they leave named.
- **L9093 SOUND** - a string capture freed as the cell alone
  claim: "whitelist, and a string capture is freed as the cell alone, so the string leaks. The"
  only path? NO. States the leak rather than hiding it; the record's reason is given.
- **L9196 SOUND** - the nullable temporary free shared by the join and exit paths
  claim: "and a temporary freed on one path cannot be freed again on the other."
  only path? NO. emitNullableFree is the single place, called by both.
- **L9209 SOUND** - the one runtime call a Vec slot release goes through
  claim: "The runtime call that releases a Vec slot: the plain header+buffer free, the element walk, or"
  only path? NO. vecFreeCall is the sentence's implementation, and it is the only place.
- **L9257 SOUND** - a string field freed under its fill flag
  claim: "so freeing under the flag frees a block and never static bytes. Without a flag the field is"
  only path? NO. The store path is what clears the flag, and the code below skips a field with no flag.
- **L9299 SOUND** - the vecelemstrings free order
  claim: "and then frees the block, which is the same order the Vec<string> local free uses. Unlike"
  only path? NO. ruu_rt_vec_free_elems is called below, and the "not skipped on an exit path" claim is the grant's own condition.
- **L9317 SOUND** - the ownership question every free of a slot asks
  claim: "it, so the free is unconditional. A slot with a flag owns it only when the flag says so - the"
  only path? NO. emitOwnedSlotFree is the single place, as stated.
- **L9428 SOUND** - a captured string's cell released before the cell
  claim: "here, before the cell itself: the record is exact, so this frees the buffer only when"
  only path? NO. ruu_rt_release_local then free is exactly the order below.
- **L9612 SOUND** - the record owning a local's own init
  claim: "here: the first append reuses or frees it, and the release at the cell's end frees it if"
  only path? NO. The ruu_rt_local_take call below is the sentence.
- **L9613 UNKNOWN** - the record never freeing a value that was handed out
  claim: "nothing read it. A read clears the record, so this never frees a value that was handed out."
  only path? NO. The clearing happens in the runtime's read path, and no fixture in the tree asserts read-then-free does not free; nothing would go red if the clear were dropped.
- **L9624 SOUND** - one fill flag per string field a block fills
  claim: "own into that field, and from then on each store frees the copy it replaces. The frame slot"
  only path? NO. The frame flag below is the sentence's implementation.
- **L9658 SOUND** - a closure bound to a name and passed only to host callbacks
  claim: "nothing but callback parameters before anything is freed."
  only path? NO. closureOnlyAtCallbackArgs is the walk the sentence describes.
- **L9800 UNKNOWN** - a bytes local freed at the end of its block
  claim: "never freed at all, so every fs::read_bytes in a loop leaked its payload."
  only path? NO. The load-bearing content is "every fs::read_bytes in a loop leaked its payload" with no fixture path; the code below is the free itself, which is SOUND for the rule but does not make the number re-runnable.
- **L9818 SOUND** - a Vec slot handed a borrow
  claim: "built, so a slot that was handed a borrow frees nothing."
  only path? NO. The ownFlag test below is the sentence's implementation.
- **L9832 SOUND** - the element-field free beating the plain element free
  claim: "it frees the fields, then the elements, then the buffer and header."
  only path? NO. The branch order below is the sentence, with the reason it must not be reordered.
- **L9840 SOUND** - an append local whose slot value is freed at the end
  claim: "itself is freed at the end, which is the same block by another route."
  only path? NO. slotFree is computed right below and skips the append release.
- **L9845 SOUND** - a promoted local's record
  claim: "is what promotion is for), so the release belongs to whoever frees the cell, not here."
  only path? NO. The promote test in the condition below is the sentence.
- **L10464 SOUND** - a string local's replaced value
  claim: "The value this string local held is replaced here. It is freed only when both halves are"
  only path? NO. Both halves are the condition below, in the order stated.
- **L10510 SOUND** - a store of a value this block did not build
  claim: "holds, and then nothing frees it."
  only path? NO. storeOwned below is the sentence's implementation.
- **L10527 SOUND** - a whole-struct store against the field fill flags
  claim: "store never reaches here with flags, because that path frees the old struct itself."
  only path? NO. The flags are only read on the field path below.
- **L10536 SOUND** - a field store whose value dies before the owner
  claim: "the old field is freed, so the store below never reads bytes it has just released."
  only path? NO. The strDup before the free below is the sentence.
- **L11061 SOUND** - the lifetime question behind diesBefore
  claim: "pointer it hands out cannot be kept: the container frees the field and the reader keeps a"
  only path? NO. diesBefore below is the sentence's implementation.
- **L11063 SOUND** - the ordering rule a root's death follows
  claim: "later dies first, because a block frees its bindings in reverse declaration order. A root that is"
  only path? NO. declDepth/declSeq and the reverse-order free are both in the file.
- **L11326 SOUND** - a lazy task run on the calling thread
  claim: "block starts with, then releases the block: no thread, no scheduler, no cancellation."
  only path? NO. ruu_rt_task_await is called right below; "no thread, no scheduler" is what that helper does.
- **L12928 SOUND** - the binding-passed-twice argument path
  claim: "the callee, which frees it as an owned parameter - but the binding's own scope-end free"
  only path? NO. Describes the double free the code below prevents, and the sentence's "exactly one of the two paths was safe" matches the copy made at 12936.
- **L12929 SOUND** - the binding passed twice
  claim: "still fires, so one block is freed twice and a correct program aborts in free(). The other"
  only path? NO. The copy at 12936 is the sentence's implementation.
- **L12943 SOUND** - a Vec argument the callee frees
  claim: "in this call. Everything else gets a private copy, so the callee never frees a shared block."
  only path? NO. ownedLocal and the mention test below are exactly the conditions stated.
- **L13374 SOUND** - a move closure bound from a block expression
  claim: "its environment and cells are never freed at all (4.00 blocks / 62.00 B an iteration against"
  only path? NO. States the leak it leaves (env and cells never freed) instead of hiding it; the 4.00/62.00 numbers name no fixture path.
- **L13415 UNKNOWN** - a closure that takes a Vec parameter through the whitelist
  claim: "frees it on every exit, exactly like a top-level function's by-value Vec parameter. A call site"
  only path? NO. "frees it on every exit" is the universal again: a closure with an early `?` or a return inside a branch is not covered by any fixture.
- **L13417 SOUND** - the call site that hands a closure its Vec
  claim: "entry), so the block is freed once and never under a caller that still holds it."
  only path? NO. callFnValue reads the closure's scope entry, as stated.
- **L13438 SOUND** - a host-handed string parameter of a callback closure
  claim: "It is freed on every exit ONLY when the body provably keeps nothing. onlyPlainReads is the same"
  only path? NO. Names its fixture: tests/wasm_leak.test.js's callback rows. The veto behaviour is the sentence's second half.
- **L13891 SOUND** - an element of a Vec reached through a struct field
  claim: "the element descriptor frees it at drop, so a shared pointer - a string literal, or a block"
  only path? NO. The receiver scoping below is the sentence, and it names the case it excludes.
- **L13892 SOUND** - the duplicate-in-place of a string field on push
  claim: "another binding still holds - would be freed when it was never heap, or freed twice. The"
  only path? NO. The struct-literal branch below is the sentence's implementation.
- **L14854 SOUND** - the collector's work arrays
  claim: "without pushing them; the sweep turns MARK back into LIVE, and they are freed below."
  only path? NO. ruu_gc_pin_block is right below and does what the sentence says.
- **L15360 SOUND** - ruu_rt_local_take
  claim: "record owns it, so the first append reuses or frees it and the release frees it if nothing read it."
  only path? NO. The function below is the sentence.
- **L15381 SOUND** - the stale cell buffer on re-point
  claim: "read can hand the buffer out. Nothing else can reach it, so it is freed where the copy is"
  only path? NO. The stale free below is the sentence.
- **L15401 SOUND** - ruu_rt_append_local_take
  claim: "cell copies that value into a buffer of its own, the old block has no other holder and is freed"
  only path? NO. The function below is the sentence.
- **L15403 SOUND** - the s->data == before case
  claim: "is copied and nothing is freed, so a second append cannot free the buffer the first one built."
  only path? NO. The same function's else path is the sentence.
- **L15972 SOUND** - a string returned by a C library
  claim: "the C library's own allocator (Ruu frees it with free()); it must not keep or free the"
  only path? NO. A contract on the C side, and Ruu's half of it (adopt and free) is real; nothing in the tree can check a third-party library against it.
- **L20257 NOT-A-CLAIM** - the launch screen releasing onto a black surface
  claim: "releases the launch screen onto a black surface and calls it drawn, which is what it did before."
  only path? NO. The grep's false positive: "releases" here is about a splash surface, not an owned block.
- **L20486 SOUND** - ruu_gfx_hash's return
  claim: "Ruu adopts the returned pointer and frees it at scope end: fresh allocation."
  only path? NO. The malloc below is the sentence's implementation.
- **L20507 SOUND** - ruu_gfx_hash_rgb's return
  claim: "Ruu adopts the returned pointer as the string and frees it at scope end,"
  only path? NO. The malloc below is the sentence, and the "MUST" is why it is a comment.
- **L22030 SOUND** - ruu_rt_task_await
  claim: "argument. await calls the thunk on the calling thread and releases the block. No scheduler, no"
  only path? NO. The function below calls the thunk on the calling thread and frees the block.
- **L23907 SOUND** - the open-handle registries
  claim: "table means the handle is not tracked; explicit free still frees it, exit cleanup skips it."
  only path? NO. ruu_trk_add/ruu_trk_free below are the sentence.
- **L24146 SOUND** - the zip working buffer
  claim: "freed here, and only the finished bytes are handed to the runtime, which owns them from then on."
  only path? NO. malloc/realloc in the struct and the free at the end are the sentence.

## What the map found

- **Two WRONG claims, both about a call result.** L12367 (the `core::ok` comment) and L10740 (a
  match on a call's Result) describe a block being freed that, on 2894b4a0, is not freed when the
  call builds it. Both are fixed on a local stack (0009 and 0010) and **neither fix is on main**.
  Until those land, main still leaks 1.00 block / 16.0 B a call on both shapes.
- **Nine UNKNOWN, and five of them are the same shape:** "frees it on every exit" (L6560, L13415),
  "never frees" (L1849, L6852) and "never frees a value that was handed out" (L9613). Every one is a
  universal about an early exit, a conditional free, or a runtime record - the exact places this
  file has already shipped a defect. Each names the fixture that would settle it.
- **Numbers without a fixture.** L1405, L2377, L9800 carry a measurement as their whole content and
  name no fixture path in the tree; L2355, L8850, L8901, L9682, L13374 carry a number beside a rule
  that stands on its own. A number nobody can re-run is a memory, not a baseline.
- **The eleven are not the dangerous set.** The two WRONG ones were already known. The nine UNKNOWN
  are the ones nobody had listed, and they are all about the same three words: *every*, *never*,
  *only*.
