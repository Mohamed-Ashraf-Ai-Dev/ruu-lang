# A struct field built by the callee is not freed

Five fixtures, one per field kind plus a scalar-only control. Each is the same shape: a callee
returns a struct literal, `main` loops N times binding the result and reading one scalar field. The
second count is the same file with 2000 changed to 4000, so a per-iteration figure is a difference
between two iteration counts and not a run-to-run comparison.

Measured on f97b6ed, host, llvm backend, release, with the live-block counter
(`tools/leak/mtrack_live.c`: `cc -shared -fPIC -O2 -o mtrack_live.so mtrack_live.c -ldl`, then
`LD_PRELOAD=./mtrack_live.so ./program`). `LIVE total=` is blocks and requested bytes alive at exit.

| fixture | what the field is | 2000 | 4000 | per iteration |
| --- | --- | --- | --- | --- |
| scalars.ruu | control, two int32 fields | 1 block / 4,096 B | 1 block / 4,096 B | 0.00 / 0.00 |
| str_lit.ruu | string, literal `"abc"` at the return site | 4,001 / 100,096 | 8,001 / 196,096 | 2.00 blocks / 48.00 B |
| str_path.ruu | string, path to a fresh concat | 4,001 / 100,096 | 8,001 / 196,096 | 2.00 blocks / 48.00 B |
| nest.ruu | nested struct, path to a callee local | 12,001 / 164,096 | 24,001 / 324,096 | 6.00 blocks / 80.00 B |
| vec_path.ruu | `Vec<uint32>`, path to a callee local | 4,001 / 1,076,096 | 8,001 / 2,148,096 | 2.00 blocks / 536.00 B |
| share.ruu | string field aliased by the caller, which still owns and frees it | 4,001 / 100,096 | 8,001 / 196,096 | 2.00 blocks / 48.00 B |

Per-site split at 2000 iterations (`tools/leak/mtrack_site.c`, `MTRK_LO=1 MTRK_HI=100000000`):

- str_lit: two sites of 24 B, one block each per iteration.
- nest: six sites, 24, 16, 8, 8, 8 B from the program plus one 24 B site with no backtrace.
- vec_path: the buffer (512 B for 64 uint32) and the 24 B Vec header.
- The canvas probe (`/downloads/canvas_field_write-ee21c0aa.ruu`, 360x640 pixels) is the same defect
  at scale: 2.00 blocks / 2,097,176 B per frame - the 2,097,152 B pixel buffer and its 24 B header.

## Where it gives up

All in `ownedStructFieldFrees` (llvm.js:812), the builder that turns a proven-fresh struct into the
list of fields to free:

- :819 `if (!src) return;` - a field with no value in the literal is skipped.
- :839 `if (!isFreshVecNewInit(src)) return;` - a Vec field is freed only when the literal's own value
  is a `Vec::new()` expression. A path is dropped silently, even though `freshFieldValue` (:1251) has
  already answered the same question for that same value, under the callee's ctx, and answered yes.
- :855 `if (src.type !== 'StructLit' || !src.ty || src.ty.k !== 'named') return;` - the same for a
  nested struct field.
- A string field matches no branch at all, so it is never freed, literal or path. That is a missing
  branch, not a freshness question: str_lit.ruu leaks with a literal at the return site.

`ownedStructFieldFreesFromType` (:872) has the same give-ups for the case where the proof has no
literal to read the fields from.

The cost is one block per site per call. It is not a page-sized leak except for the Vec case, where
the buffer is the size of the canvas.

## On what path the shipped sites sit

The 21 shipped `return <Struct with a string field> {…}` sites are setup, rebuild, event and request
paths, not paint. Chains followed by reading the callers in the tree:

- kit `box_row` / `box_col` / `leaf` (`compiler/stdruu/kit.ruu` 79, 85, 91): reached from `build_tree`
  in `examples/demo/kitweb/main.ruu:44`, so per rebuild. `redraw` (:99) calls only `kitdraw::draw`
  (:108, :112), which constructs nothing.
- `touch::centroid` (`touch.ruu` 240, 246): per gesture event.
- `ui::route` (`ui.ruu` 546): reached through `set_route` from `popstate` and `hashchange`
  (`ui.ruu` 624-625), so per navigation event.
- scene `apply` / `unapply` / `local_position` / `world_position` (`scene.ruu` 91, 112, 328, 329,
  380): per hit-test and per transform.
- web `request` and its `with_*` builders (`web.ruu` 512, 523, 526, 531, 537): per request.

Caveat worth keeping, so nobody has to derive it twice: an app that rebuilds its widget tree every
frame turns the three kit sites into 48 B a frame. That is a legitimate pattern, and it is not what
the shipped demo does. No per-frame figure is claimed for shipped code. The canvas probe above is
the case where the per-call cost is page-sized, and there the leak is per frame by construction.

`share.ruu` is the sixth fixture and the only one that is about ownership rather than freshness: the
callee puts a parameter's string into the field, so the buffer has two holders and the caller is the
one that frees it. It measures the same 48 B per iteration as `str_path.ruu` today, because nothing
frees a string field at all, so the number cannot tell the two cases apart. Its job is the other
half: it must stay alive. A fix that frees a string field because the value was constructed here,
rather than because the field is the buffer's only owner, turns this fixture into a double free,
and a double free is worse than the leak. Any rule that licenses a string-field free has to be
stateable in one sentence for the case it covers; a case with no sentence stays vetoed.

## After the fix (58bd8f3)

Per iteration, the difference between 2000 and 4000, same instrument and command:

| fixture | before | after | rule |
| --- | --- | --- | --- |
| scalars | 0.00 / 0.00 | 0.00 / 0.00 | control |
| str_lit | 2.00 / 48.00 | 0.00 / 0.00 | a string literal is a pointer into the program's data, so the field owns nothing and the block is freed on its own |
| vec_path | 2.00 / 536.00 | 0.00 / 0.00 | a Vec field whose value is a path to a local the callee bound once to Vec::new(), which is the question freshFieldValue already answers |
| nest | 6.00 / 80.00 | 0.00 / 0.00 | a nested struct field whose value is a path to a local the callee built and does not free: taken, and recursed through the struct definition. It reached 0.00 when a move-type literal started counting as owned (compiler/ir/takes.js), so the inner struct's block is freed instead of cloned |
| str_path | 2.00 / 48.00 | 2.00 / 48.00 | no rule: the AST says a fresh concat, the emitted pointer is static, and this pass cannot tell them apart |
| share | 2.00 / 48.00 | 2.00 / 48.00 | no rule: the field takes a parameter, which has two owners |
| canvas probe | 2.00 / 2,097,176 | 0 per frame (1 block / 4,096 B total) | the Vec path rule at scale |

Two residuals, stated so nobody reads the table as "done":

- `nest` is 0 blocks / 0 B per iteration. It was 1 block of 8 B while the inner struct's block was
  cloned rather than freed; marking a freshly built move-type literal as owned (compiler/ir/takes.js)
  removed the clone, so the recursion into the nested field now frees the block it built.

## The literal builder now asks the FromType question (17da7f9 + the fix on top)

The inversion worth remembering: the same struct, with the same reads, leaked **536 B an iteration
less** when a call sat in the middle of it than when it was a plain local literal. `let t =
keep(Held { … })` went through `ownedStructFieldFreesFromType`, which frees a Vec field on the type
and the reads alone, while `var h = Held { … }` went through `ownedStructFieldFrees`, which gave up
on any Vec field whose value was a path (`if (!isFreshVecNewInit(src) …) return;`). A defect that a
call cures is a defect in the builder that does not ask the FromType question.

The rule, in one sentence: a Vec field whose value is a path to a local this body bound once to
`Vec::new()` owns the block and buffer the field got, because either the local's block moved into
the field or the literal copied it, and nothing outside the new struct can reach it. The predicate
is `freshFieldValue`, which already refuses a parameter, a second binding, a captured local and any
non-scalar element type. `share.ruu` is the negative control and stays at 2.00 / 48.00: a parameter
has two owners, so its string must not be freed.

| fixture | before | after | why |
| --- | --- | --- | --- |
| vec_owned_local | 2.00 blocks / 536.00 B | 0.00 / 0.00 | the Vec-on-a-Path give-up above |
| keep_return | 1.00 / 16.00 | 1.00 / 16.00 | unchanged: the call path already freed the buffer and header |
| keep_return_str | 2.00 / 48.00 | 2.00 / 48.00 | no rule for a string field, as documented above |

Open residual, named rather than folded in: `keep_return` leaves **one 16 B block per iteration**
from a single site (`mtrack_site`: `cnt=2000 bytes=32000` at 2,000 iterations, one backtrace into the
program). It is not the Vec header, which is 24 B. It stays its own item until it is identified.

## The append buffer, and a fix that was withdrawn

A shape this record does not own but should not lose: a loop that appends to a string costs
**1.00 block / 32.00 B per iteration** on this tree, measured with the same counter
(200,000 iterations: 200,001 blocks / 6,404,096 B; 400,000: 400,001 / 12,804,096 B).

A fix for it was written, measured and withdrawn. It made the block flat - 1 block / 4,096 B at both
counts - by freeing the buffer the appends built at the end of the block, and the same commit made
`tests/bignum.test.js` fail 2 of 6 on the llvm backend with `munmap_chunk(): invalid pointer`: an
invalid pointer handed to free, from a program that appends and reads its string back. The block
count was the only thing that was measured, and it was the one thing that looked right.

So the leak is 32 B per iteration and it stays there until the shape has a functional test: a
program that appends, hands the buffer somewhere, and reads it back, so a free of live memory shows
up as a wrong answer or a crash rather than as a clean zero. Do not re-propose the flat block without
that test, and do not read the 32 B as an unfixed oversight - it is a fix that was tried and taken
out, and the commit history says so.

## Which append paths still leak (32c3841)

The change is a free, so the record states the guard rather than "a free was added". The emitter calls
`ruu_rt_append_local_take` only for a local whose own value is fresh, has not been read, and is not
captured, and inside the runtime the free sits in the copy branch under `if (s->data != before)`: when
the cell already holds the value nothing is copied and nothing is freed, so a second append on the
same cell cannot free the buffer the first one built. That last clause is the failure 8242871 had.

Shapes measured on 32c3841, host, llvm backend, live-block counter, 20,000 vs 40,000 iterations, the
same command as every other number here. Init is inside the loop unless the row says otherwise:

| shape | per iteration | take path |
| --- | --- | --- |
| `var s: string = to_string(12); s = s + "x";` (append_init.ruu) | 1.00 block / 32.00 B | yes |
| the append inside a branch, `if i >= 0 { s = s + "x"; }` | 1.00 / 32.00 | yes |
| `s += "x"` | 1.00 / 32.00 | yes |
| `s = s + "x" + "y"` | 1.00 / 32.00 | yes, first append of the chain only |
| read first (`acc += len(s)`), then append | 2.00 / 35.00 | no |
| captured by a closure, then append | 3.00 / 15.00 | no |
| init outside the loop, append inside | no per-iteration leak: 2 blocks at both counts, 36,864 -> 69,632 B, one buffer growing a char at a time | yes, on the first append |

The read-first row still shows the 3 B, and it is the veto rather than a miss in the take condition: a
read of the local calls `ruu_rt_share_local`, because a read can hand the buffer to a snapshot, and
this pass cannot tell `len(s)` from `let snap = s`. The block stays alive, which is the safe
direction. The captured row's third block per iteration is the closure's environment, not the string.

So the defect the todo names is fixed for the unread case and still open for the read-first case. It
stays open on the todo with that shape named, rather than being closed as fixed or filed as a
limitation.

## The append cell owns the buffer its appends build

The cell (`RuuLocalString`, one per string local, hoisted to the frame) is the owner of the buffer its
appends build. It records that ownership as a non-null `data` pointer and gives the record up on a
read that could hand the buffer out: `ruu_rt_share_local` sets `data = NULL`. The invariant this
change rests on, stated so the next person can check the code against it: **any retaining read clears
the record, and every exit route that can carry the value out is either a retaining read or an exit
that skips the release.** It was "any read clears the record" until `len` was classified as a read
that keeps nothing (the next section), and the weaker sentence must not be left standing next to code
that no longer satisfies it. Two places free what the cell still owns:

- where the copy is decided (`ruu_rt_append_local`, `ruu_rt_append_local_take`): if the cell still
  holds a buffer and is being re-pointed at a different one, that buffer has no other holder and is
  freed there;
- at the end of the binding (`ruu_rt_release_local`, emitted at the block's end for every append
  local): the cell frees what it still holds. An early exit - return, break, continue - does not
  release, because the value leaving the frame may be the one the cell holds, and a leak there is the
  safe direction.

That is the difference from the withdrawn fix below. The free is not "the end of the block frees the
local's string"; it is "the cell frees the buffer the cell owns". A read clears the record, so the
cell can never free a buffer it handed out - which is exactly what made 8242871 double free. The
functional test is `tests/string_append_owner.test.js`: 100,000 appends read back through a snapshot,
a closure, a function that appends again and returns it, and a rebind between two appends, on all
four backends. It caught a real wrong free while this change was being written: the first version
released the cell on a return as well, and the test went red on llvm and wasm with
`free(): double free detected in tcache 2`.

Measured on the change, host, llvm, same counter and the same 20,000 vs 40,000 command as every other
number here:

| shape | before | after |
| --- | --- | --- |
| `var s = to_string(12); s = s + "x";` in a loop, read after the append (append_init.ruu) | 1.00 / 32.00 | 1.00 / 32.00 |
| the append inside a branch | 1.00 / 32.00 | 1.00 / 32.00 |
| `s += "x"` | 1.00 / 32.00 | 1.00 / 32.00 |
| `s = s + "x" + "y"` | 1.00 / 32.00 | 1.00 / 32.00 |
| read before the append | 2.00 / 35.00 | 1.00 / 3.00 |
| declared outside the loop, re-pointed inside (append_cell.ruu) | 1.00 / 32.00 | 0.00 / 0.00 |
| declared inside the loop, never read | 1.00 / 32.00 | 0.00 / 0.00 |
| captured by a closure | 3.00 / 15.00 | 3.00 / 15.00 |

The 32.00 B left in the first four rows is the read after the append: it clears the cell's record, so
the cell no longer knows the buffer is its own. Recovering that is the read-classification change, not
this one, and those rows hold still on purpose until it lands. The 3.00 B left in the read-before row
is the init block, which the plain append copies from without freeing because the same read vetoed the
take.

## A read that keeps nothing does not take the record

`len(s)` calls `ruu_rt_len`, which walks the bytes and returns a count: it stores no pointer and
returns none, so a bare local name passed to it is not handed out. The emitter marks that argument as
a non-retaining read, and the name read then neither calls `ruu_rt_share_local` nor sets `readYet`, so
the cell keeps its record and the take stays eligible. Everything else stays retaining and still
clears the record: a binding, an assignment, a field store, an argument to a user function, a return,
an index, a call the check cannot see into.

The classification is per call and has to be shown from the implementation, not from a name. Two
calls are marked today, each with its own call site and its own proof: `len`, because `ruu_rt_len`'s
body is a loop over the bytes and a return of the count, and `print`, because `ruu_rt_print`'s body is
`fputs(s, stdout); fputc('\n', stdout);` - a copy into stdout's buffer, with no static in the function
and no store of `s` anywhere in it, so nothing survives the call. `print` was the one to check twice: a
buffered writer that kept a reference to its argument across calls would make it retaining, and this
one does not. On Android the same function is `__android_log_write(4, "ruu", s)`, which copies into
logcat. `streq` is proven the same way and is not marked yet.

Measured after the classification, host, llvm backend, same counter and the same 20,000 vs 40,000
command as every other number here:

| shape | before | after |
| --- | --- | --- |
| append_init.ruu (read after the append) | 1.00 / 32.00 | 0.00 / 0.00 |
| the append inside a branch | 1.00 / 32.00 | 0.00 / 0.00 |
| `s += "x"` | 1.00 / 32.00 | 0.00 / 0.00 |
| `s = s + "x" + "y"` | 1.00 / 32.00 | 0.00 / 0.00 |
| read before the append | 1.00 / 3.00 | 0.00 / 0.00 |
| declared outside the loop, re-pointed inside (append_cell.ruu) | 0.00 / 0.00 | 0.00 / 0.00 |
| declared inside the loop, never read | 0.00 / 0.00 | 0.00 / 0.00 |
| captured by a closure | 3.00 / 15.00 | 3.00 / 15.00 |
| `print(s)` after the append (print_local.ruu) | 1.00 / 32.00 | 0.00 / 0.00 |

Every append shape is 0.00 / 0.00 per iteration. The closure row is not this defect: the capture cell
is not freed when the closure is dropped, and it has its own todo and its own change.

The read-after-append shapes are the ones that start freeing here, so they are the ones the functional
test had to grow: `tests/string_append_owner.test.js` now also runs 10,000 iterations that read the
value back through a snapshot taken after the append, through a function that returns the same
pointer, and through a value that leaves its block by assignment, and it checks all three.

## Which reads are proven not to keep the buffer

A verdict here only matters for a call that can take a local's own string in the position that can
reach the take: a bare local name that is appended to, where the local's init was a fresh temporary,
unread and uncaptured. In any other position the compiler is retaining by default, and that default is
the safe direction - a read that is not proven non-retaining clears the cell's record, the block is not
freed, and the cost is a leak rather than a dangling pointer.

Proven by reading the body, and marked in the code:

- `ruu_rt_len`: `for (const unsigned char* p = (const unsigned char*)s; *p; p++) { if ((*p & 0xC0) != 0x80) n++; } return n;`
  - it walks the bytes and returns a count, stores no pointer, returns none. Marked in the emitter
  for a bare local name.
- `ruu_rt_print`: `fputs(s, stdout); fputc('\n', stdout);`, and `__android_log_write(4, "ruu", s)` on
  Android. Both copy the bytes into a buffer the function does not own; there is no static in the
  function and no store of `s` anywhere in it, so nothing keeps a reference across calls. Marked in
  the emitter for a bare local name, and pinned by `print_local.ruu`: 1.00 block / 32.00 B per
  iteration before, 0.00 / 0.00 after, and 1.00 / 32.00 again with the mark removed.

Proven by reading the body, not marked yet - marking one is its own call site, its own proof and its
own measurement, and it is not marked on the strength of the others:

- `ruu_rt_streq`: `return strcmp(a, b) == 0;` - returns an int, reads both arguments, keeps neither.

Everything else is retaining, because it has not been proven - not because it was checked and failed.
The two errors below are why "it looks like it only reads" is not a verdict.

## Two verdicts a text matcher got wrong

Both came from a first attempt at generating the list of string-taking runtime functions mechanically.
They are kept here because they are the reason the verdicts above are read and quoted rather than
produced by a rule:

- `ruu_rt_len` came out as "stores it": the body declares `const unsigned char* p = (const unsigned
  char*)s`, and a pointer declaration with an initialiser reads exactly like a store through a
  pointer.
- `ruu_rt_streq` came out as "returns it": the body is `return strcmp(a, b) == 0;`, and the return
  line mentions the parameter. It returns an int; the pointer never comes back.

Both are a matcher reading a line and calling it a fact. Answering "does this body keep the pointer"
needs the return type parsed, a declaration told apart from a store, and the callees followed - which
is why a generated register of all 304 string-taking functions is not in this record, and why the
verdicts that are here each quote the body they came from.

## The closure owns its capture cell

A captured local is heap-promoted: its storage is an 8-byte cell on the heap, the frame's local is a
reference to that cell, and the closure object holds the pointer to it. That is why a closure can
outlive the frame that built it. It is also why the cell belongs to the closure and not to the frame:
dropping the closure frees the cell, and the frame must never free it, or a closure called after its
defining function returns reads freed memory.

The change makes the drop free the cell for every capture in the block, including when the captured
local is assigned after the closure was built - an assignment changes what the cell holds, not who
owns the cell. Before it, a captured local that was assigned after the closure was built dropped out of
the free list entirely and the cell leaked. What the cell holds is a separate question and is not
answered by this: the cell has no record of whether anything else holds the string inside it, so the
string and the append that replaces it still leak, and the row says so.

Measured, host, llvm backend, live-block counter, 2,000 vs 4,000 iterations (the fixture's own counts),
same instrument and command as every other number here:

| shape | before | after |
| --- | --- | --- |
| closure_cell.ruu: closure built and dropped in a loop, the captured local assigned after it | 3.00 blocks / 15.00 B | 2.00 blocks / 7.00 B |

The same 3.00 / 15.00 measures at the branch base 34470ab, so the defect predates the branch. The two
blocks that remain are the string the cell was given (3 B) and the append that replaced it (4 B).

The other side of the change is the one that can crash, and it has its own file:
`tests/closure_capture.test.js` runs a closure returned from a function and called by the caller after
the frame is gone, a closure stored in a struct field and called through the field, a closure replaced
by a later binding, and a closure built and dropped in a loop that reads the cell after the local was
reassigned - on interp, js, llvm and wasm. All four green. With the change reverted the closure_cell row
measures 3.00 blocks / 15.00 B and the leak test is red.

## What the cell holds: the same record, in the cell

The cell now carries the append cell's record inside itself, because the two cells ask the same
question - does anything else hold this string - and two records for one question drift. The promoted
cell is 32 bytes: the value at offset 0, a `RuuLocalString` record at offset 8, so `slot.append` is a
`getelementptr i8, ptr cell, i64 8` and every read, append and release path that already worked on a
frame local's record works on this one unchanged. The record lives in the cell and not in the frame
because the cell is the thing that outlives the frame.

- **Ownership at the binding.** A promoted string local's fresh init is taken by the record at the
  binding (`ruu_rt_local_take`: data = the block, len = strlen, cap = len + 1), so the first append
  reuses that block instead of orphaning it. This is where the 3 B in the old row came from.
- **Reads.** A read of the name in the frame already emitted `ruu_rt_share_local` for an append local;
  the same call now clears this record. Inside a closure body the name is read through the env, so the
  body's slot carries the record's address (cell + 8) and a read there clears it too. That second one
  is not optional: the body can hand the string to its caller with `return s`, and without the clear
  the cell would free bytes the caller still holds. Measured: with the body-read clear removed, a
  program that keeps the returned string past the block prints `kept kept ke` and `len 6` instead of
  `kept 12x` and `len 3`.
- **The release.** The closure's drop releases the record and then frees the cell. On an early exit
  (return, break, continue) the cell is freed without the release, as before: the value leaving the
  frame may be the one the cell holds, and leaking it is the safe direction.
- **Move closures** copy the value into a fresh cell of their own, which has no record, so a move
  closure's captured string still leaks. That is unchanged and not measured here.

Measured the same way, 2,000 vs 4,000 iterations:

| shape | before | after |
| --- | --- | --- |
| closure_len.ruu: the body reads the captured local through `len`, so nothing hands it out | 2.00 blocks / 7.00 B | 0.00 / 0.00 |
| closure_cell.ruu: the body is `return s`, so the string is handed out | 2.00 blocks / 7.00 B | 1.00 block / 6.00 B |

closure_cell is the row that cannot reach 0.00 / 0.00 without being wrong: its closure returns the
captured string, which is a retaining read, so the cell forgets the buffer and must not free it. The
block that is left is the append's own buffer - 6 B and not 4 B, because the take sets cap to len + 1
and the first append doubles it. Freeing it would be a use-after-free, which is what the
`kept past the block` test in `tests/closure_capture.test.js` catches. closure_len is the same cell
with a body that does not hand the string out, and it reaches zero: that is what proves the record is
exact rather than "a captured string is never freed".
## Caller-built struct with a Vec moved in (re-made 2026-12-07)

The fifth fixture's shape is a callee returning the struct. This one has no callee at all: `main`
builds a `Vec<uint32>` of 64 elements in its own frame, moves it into a struct literal, reads one
scalar field, and lets the struct go out of scope. Fixture `vec_owned_local.ruu`. Measured on a6a4c10
plus the uncommitted `compiler/ir/takes.js` move-marking change, host, llvm backend, same instrument
and command as the table above (live-block counter, 2000 vs 4000 iterations):

| fixture | what the field is | 2000 | 4000 | per iteration |
| --- | --- | --- | --- | --- |
| scalars.ruu | control, two int32 fields | 1 block / 4,096 B | 1 block / 4,096 B | 0.00 / 0.00 |
| vec_owned_local.ruu | `Vec<uint32>` built by `main`, moved into a caller-built struct. Now a row in `tests/leak_struct_fields.test.js` | 4,001 / 1,076,096 | 8,001 / 2,148,096 | 2.00 blocks / 536.00 B |

536.00 B is the 24 B Vec header plus the 512 B payload for 64 `uint32`, so the caller-built shape
leaks the same per-iteration amount as `vec_path.ruu`. Ownership does not change the number: nothing
frees a Vec field on scope exit either way, so the byte count still cannot tell the two apart.

The move-marking change named above is not in this tree: the row records a measurement taken with it
applied, and it is here as a record of the shape, not as a passing test. The fixture is checked in so
the shape is reproducible; it is not yet wired into `tests/leak_struct_fields.test.js`.


## The element walk: one shape now zero, one still open

Two shapes the release notes stated as open are pinned here so the number cannot decay into a claim.
The first WAS open and is now zero, and it is pinned at zero so it cannot come back; the second is
still open. Both are one element built and pushed into a fresh `Vec`, dropped with the `Vec`, measured
with the same counter and the same 2,000-against-4,000 command as every other number in this file. The
figure after the dash is what the row in `tests/leak_struct_fields.test.js` asserts and the figure in
brackets is the one it replaced, kept so the transition is visible:

| fixture | 2000 | 4000 | per iteration | what it is |
| --- | --- | --- | --- | --- |
| vec_nested_owned.ruu | 1 block / 4,096 B [was 8,001 / 228,096] | 1 / 4,096 [was 16,001 / 452,096] | 0.00 blocks / 0.00 B - WAS open at 4.00 / 112.00, now zero and pinned there | a `Vec` of structs whose element owns an inner `Vec` holding two entries |
| vec_string_field.ruu | 2,001 / 68,096 | 4,001 / 132,096 | 1.00 block / 32.00 B | the same shape with a string field built at runtime |

The numbers in this table are a copy of the rows in `tests/leak_struct_fields.test.js`; the row is the
source. 04d74385 is the commit that took `vec_nested_owned` from 4.00 / 112.00 to zero, and it is the
commit named in the row's own comment. The 1 block / 4,096 B that remains is the static residue every
program carries, not the element.

The block count is the assertion that matters and the byte figure sits beside it: blocks do not depend
on the machine, bytes follow the allocator. If a runner reads different bytes at the same block count,
that is a fact about the allocator, and the row is adjusted once with the machine named rather than
widened until it fits.

The first row was also the control for the second: with the inner `Vec` left empty it read 3.00 blocks /
48.00 B before the fix, so the count followed the element's own buffer rather than being a constant per
call. The second row still asserts equality in both directions, so a fix that makes it read 0.00 turns
the pin red and the row has to be replaced with the reason for the fix. The first row is pinned at zero
for the opposite reason: a change that stops walking into the nested `Vec` turns it red, and the row
stays rather than being deleted.
