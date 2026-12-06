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
| nest | 6.00 / 80.00 | 1.00 / 8.00 | a nested struct field whose value is a path to a local the callee built and does not free: taken, and recursed through the struct definition |
| str_path | 2.00 / 48.00 | 2.00 / 48.00 | no rule: the AST says a fresh concat, the emitted pointer is static, and this pass cannot tell them apart |
| share | 2.00 / 48.00 | 2.00 / 48.00 | no rule: the field takes a parameter, which has two owners |
| canvas probe | 2.00 / 2,097,176 | 0 per frame (1 block / 4,096 B total) | the Vec path rule at scale |

Two residuals, stated so nobody reads the table as "done":

- `nest` is 1 block of 8 B per iteration, not zero. The outer block and its fields are freed; the
  inner struct's own block still leaks, so the recursion into the nested field is returning an
  empty sub-list (onlyFieldInnerReads on `b.inner.v` is the likely refusal). Chase it with
  RUU_DBG_FIELD.
- `str_path` and `share` are unchanged and must stay that way until a rule exists that can tell a
  heap string from a static one at this level. Freeing a string field on freshness alone would call
  `ruu_rt_free` on `@.str` for `str_lit` and on the caller's buffer for `share`: a crash and a
  double free, both worse than the leak.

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
