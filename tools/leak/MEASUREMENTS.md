# The leak figures quoted in the 1.0.0 release notes

This is the record behind six numbers that appear in public release notes. Every one of them was
measured on branch `leak/harness` at commit `5a5b3a1`, with the two instruments in this directory,
on a release build, at two frame counts. The branch is not on origin: it exists as a git bundle,
because this lane has no credentials to push. Everything below reproduces from a clone of that
bundle.

Nothing here is a claim that the kit pages are leak-free. It is a record of what was measured, on
which program, in which mode.

## 1. The figures

| page | program | mode | per redraw |
| --- | --- | --- | --- |
| kitweb (`examples/demo/kitweb`) | `kitredraw_15.ruu` / `kitredraw_45.ruu` | as written | **63.00 B / 22.00 blocks** |
| kitdemo-ar (`examples/kit-demo-ar`) | `kitdemo_ar_hoist_15.ruu` / `_45.ruu` | canvas hoisted out of the loop | **1,087.00 B / 32.00 blocks** |
| kitdemo-ar (`examples/kit-demo-ar`) | `kitdemo_ar_15.ruu` / `_45.ruu` | as written, canvas allocated every frame | **2,098,319.00 B / 35.00 blocks** |

The raw live totals each figure comes from, as printed by `mtrack_live.so`:

    kitredraw_15            LIVE total=1235 bytes=1280294
    kitredraw_45            LIVE total=1895 bytes=1282184
    kitdemo_ar_hoist_15     LIVE total=2941 bytes=3526582
    kitdemo_ar_hoist_45     LIVE total=3901 bytes=3559192
    kitdemo_ar_15           LIVE total=2983 bytes=32887830
    kitdemo_ar_45           LIVE total=4033 bytes=95837400

Per redraw is `(live at 45 - live at 15) / 30`, on the same binary and the same build mode:

    kitweb         (1895 - 1235) / 30 = 22.00 blocks   (1282184 - 1280294) / 30 = 63.00 B
    kitdemo-ar     (3901 - 2941) / 30 = 32.00 blocks   (3559192 - 3526582) / 30 = 1087.00 B
    kitdemo-ar     (4033 - 2983) / 30 = 35.00 blocks   (95837400 - 32887830) / 30 = 2098319.00 B
      as drawn

The two kitdemo-ar rows are the same page measured two ways. `_hoist_` moves the
`gfx::new_canvas` call out of the frame loop, which is how `kitredraw_NN.ruu` already treats its
canvas, so the two programs measure the same thing. The as-written row is what the page actually
does: it allocates a fresh canvas every frame. Quote the hoisted figure when comparing the two
pages, and quote the as-drawn figure when describing what the page costs as it is written.

## 2. Where the bytes are

Symbol builds, `mtrack_site.so`, 30-frame differential, grouped by full backtrace. Every split sums
to its figure exactly, in both bytes and blocks.

**kitweb, 63.00 B / 22.00 blocks per redraw**

    36.00 B / 18 blk   ruu_std_bin_to_utf8 <- arabic::char_string <- run_text
                       one 2 B string per codepoint; the page draws 18 codepoints
                       ("Share" + "Export" + "Details" = 5 + 6 + 7)
    24.00 B /  1 blk   ruu_rt_vec_new <- redraw
                       the empty Vec<comp::Img> the frame hands to kitdraw::draw
     3.00 B /  3 blk   ruu_std_str_new <- run_text
                       one 1 B buffer per drawn text run; three runs, so three blocks

**kitdemo-ar hoisted, 1,087.00 B / 32.00 blocks per redraw**

    36.00 B / 18 blk   ruu_std_bin_to_utf8 <- arabic::char_string <- run_text
                       the same mechanism as kitweb, same 2 B per codepoint, same 18 codepoints
    24.00 B /  1 blk   ruu_rt_vec_new in main
                       the same empty-Vec-header mechanism, from the frame body's own local
     3.00 B /  3 blk   ruu_std_str_new <- run_text
                       the same mechanism, one buffer per drawn run
    1,024.00 B / 10 blk  Arabic shaping, which the kitweb page never exercises:
        512.00 B / 2 blk  ruu_rt_vec_push_slot <- shape::lay_rtl <- shape::draw_rtl <- draw_rtl_chain
        384.00 B / 2 blk  ruu_rt_vec_clone (data) <- shape::draw_rtl
         48.00 B / 2 blk  ruu_rt_vec_new <- shape::lay_rtl
         48.00 B / 2 blk  ruu_rt_vec_clone (header) <- shape::draw_rtl
         32.00 B / 2 blk  ruu_rt_alloc <- shape::lay_rtl

**kitdemo-ar as drawn, 2,098,319.00 B / 35.00 blocks per redraw**

    2,097,152.00 B / 1 blk   ruu_rt_vec_push_slot <- gfx::new_canvas
                             the canvas pixel buffer, 524,288 uint32 of capacity
       56.00 B / 1 blk       ruu_rt_alloc <- gfx::new_canvas
       24.00 B / 1 blk       ruu_rt_vec_new <- gfx::new_canvas
    plus the whole hoisted split above: 1,087.00 B / 32.00 blocks

1,087 + 2,097,232 = 2,098,319 B and 32 + 3 = 35 blocks. The canvas is 99.95 percent of the page's
per-redraw cost as written. It is a site, not a mechanism: the defect behind it is an ownership
proof gap, described in section 6, and nothing in the release notes should call it a canvas bug.

## 3. Commands

From a clean checkout of `leak/harness` at `5a5b3a1`. `RUU_ZIG` points at a zig toolchain the
compiler lane documents; any 0.17.x works.

    export RUU_ZIG=/path/to/zig

Build the two instruments (they are the only things that produce block counts):

    cc -shared -fPIC -O2 -o /tmp/mtrack_live.so tools/leak/mtrack_live.c -ldl
    cc -shared -fPIC -O2 -o /tmp/mtrack_site.so tools/leak/mtrack_site.c -ldl

Build a page harness at the two frame counts. The frame count is in the file name and in its
`let total: int64 = N;`; `kitdemo_ar_*.ruu` are generated by `tools/leak/programs/mkharness2.mjs`
from `examples/kit-demo-ar/kitdemo.ruu`, and `kitredraw_*.ruu` by `mkharness.mjs` from the kitweb
page. Both are committed, so no generation step is needed to reproduce these numbers.

    node bin/ruu.js build tools/leak/programs/kitredraw_15.ruu -o /tmp/kw15 --backend=llvm --module-root=examples/demo/kitweb
    node bin/ruu.js build tools/leak/programs/kitredraw_45.ruu -o /tmp/kw45 --backend=llvm --module-root=examples/demo/kitweb
    node bin/ruu.js build tools/leak/programs/kitdemo_ar_hoist_15.ruu -o /tmp/ka15 --backend=llvm --module-root=examples/demo/kitweb
    node bin/ruu.js build tools/leak/programs/kitdemo_ar_hoist_45.ruu -o /tmp/ka45 --backend=llvm --module-root=examples/demo/kitweb
    node bin/ruu.js build tools/leak/programs/kitdemo_ar_15.ruu -o /tmp/kad15 --backend=llvm --module-root=examples/demo/kitweb
    node bin/ruu.js build tools/leak/programs/kitdemo_ar_45.ruu -o /tmp/kad45 --backend=llvm --module-root=examples/demo/kitweb

Run each one through the measuring wrapper, which withholds the number unless the program exited 0
and the counter printed a total - a flat pair from a program that trapped reads exactly like a clean
shape otherwise. These harnesses echo a frame count rather than an iteration count, so no --expect is
passed and the exit status plus the counter's own line are the two witnesses:

    for n in kw15 kw45 ka15 ka45 kad15 kad45; do
      printf '%-6s ' $n
      ( cd /tmp/$n && node /path/to/repo/tools/leak/measure.mjs --preload=/tmp/mtrack_live.so -- \
          env setarch $(uname -m) -R MALLOC_PERTURB_=165 GFX_DIR=. ./program )
    done

For the split in section 2, rebuild with symbols and run under the site tracker. The site tracker
prints one `SITE cnt= bytes= bt=` line per allocation site, and the per-redraw groups are the
difference between the 45-frame and 15-frame runs:

    RUU_KEEP_SYMS=1 node bin/ruu.js build tools/leak/programs/kitredraw_45.ruu -o /tmp/kw45s --backend=llvm --module-root=examples/demo/kitweb
    ( cd /tmp/kw45s && setarch $(uname -m) -R env LD_PRELOAD=/tmp/mtrack_site.so MALLOC_PERTURB_=165 GFX_DIR=. ./program > /tmp/site45.txt 2>&1 )

Diff the site tables by backtrace, divide by 30, and check that the groups sum to the live-tracker
figure before believing any single line.

The automated form of the kitweb figure is `tests/leak_page_gate.test.js`. It builds the page at
both frame counts, prints the live totals and the per-redraw figure, and requires zero. It is red
today at 63.00 B / 22.00 blocks, and that value is written into its header so nobody has to
remember it.

## 4. The branch

    branch  leak/harness
    commit  5a5b3a1

Not on origin. This lane has no push credentials and the remote refuses an unauthenticated client,
so the branch travels as a git bundle and nothing else. `git clone -b leak/harness <bundle>` gives
a clean tree at the tip; the bundle's sha256 is recorded wherever the bundle is stored. If you are
reading this from a clone, you already have the branch, and `git log --oneline -1` should say
`5a5b3a1`.

## 5. Two settings a total is wrong without

**`MALLOC_PERTURB_=165` on every run.** Without it the allocator's reuse pattern changes which
blocks a program frees, and the same binary gives different live totals between runs. Every figure
above was taken with it set. A number measured without it is not comparable to these.

**The site tracker's size window at its full default, `MTRK_LO=1 MTRK_HI=100000000`.** A narrowed
window silently leaves large blocks out of every `SITE` line and out of its own sum, and its sum
then agrees with itself. An older default of 33..1024 bytes reported 61 blocks per redraw for a
leak the live tracker measured at 175. Leave the window alone, and check that the `SITE` sums equal
the `mtrack_live` totals before believing either.

Two more that the same runs need: symbols in the binary (`RUU_KEEP_SYMS=1`) or the site tracker
prints addresses with no names, and ASLR off (`setarch $(uname -m) -R`) or one allocation site
hashes differently between two runs and appears twice.

## 6. What these figures do and do not claim

A per-redraw figure is the difference between two frame counts on the same binary, so it measures
only what grows with the number of redraws. An allocation that happens once and is never freed
cancels out of it, and so does a fixed pool. A flat per-redraw figure is therefore not a zero
claim: a program can show 0 blocks per redraw and still hold every block it ever allocated. The
instrument sees only memory from malloc, calloc and realloc; not mmap, not the stack, not static
storage. It counts everything alive at exit, so it cannot tell a leak from a cache or font table the
program keeps on purpose. And a block count is not a severity: the same 3-block figure covers 3 B
and 2 MiB, which is why every number here is given in both blocks and bytes.

Two ownership conditions behind these figures are characterised by probes in
`tests/leak-minimal/`, each a program small enough that only one line varies:

- `canvas_field_write.ruu`: a struct local that is written through loses its drop. One field write
  turns a flat 4,096 B into 2,097,232 B / 3 blocks per iteration. Negatives: `canvas_probe.ruu`,
  `canvas_probe_mut.ruu`, `struct_vec_return_pos.ruu`, `struct_vec_return_mut.ruu`,
  `struct_vec_return_shape.ruu`, `vec_return_neg.ruu`, all flat.
- `struct_vec_caller_built.ruu`: a Vec moved into a struct built in the caller loses its header and
  payload, 2 blocks / 1,048 B per iteration, even when the struct is only read. Negative:
  `vec_local_caller.ruu`, the same Vec as a bare local, flat.

The compiler lane's own reading of the 2 MiB is narrower than either probe: two defects, one worth
56 B per frame (a field write vetoing the struct's drop) and one worth 2,097,176 B per frame (a
struct local bound to a call whose callee builds a Vec by pushing in a loop, so the ownership proof
never produces an entry for that field). This document records what the instrument measured; which
rule fixes it is the compiler lane's record, not this one.

## The closure drop, read at three points

Branch `ws/ebackend-loc2`, base `129adff`, host llvm, `--backend=llvm --cap=args`. The two fixtures
are in `tools/leak/fixtures/` and both print `t=106` and `w=30`.

    node bin/ruu.js build --backend=llvm --cap=args --out=/tmp/tp tools/leak/fixtures/three_point_nonescaping.ruu
    LD_PRELOAD=$PWD/tools/leak/livelog.so /tmp/tp/program 2>events.log
    node tools/leak/points.mjs events.log --env 56 --buffer 1032

Each fixture captures a `Vec<int64>` of 100 elements and three scalars: four cells, so the
environment is a 56-byte block, and the captured Vec grows to a 1024-byte buffer (1032 usable). Both
sizes are unique in these programs, which is how the reader names the closure among the runtime's own
allocations. It was five captures until the environment gained its third header word and the block
became 64 bytes - the same usable size as a 64-byte Vec growth buffer - so one capture was dropped to
keep the marker unambiguous.

`three_point_nonescaping.ruu`, the closure built, called and dropped inside one function:

    environment 56 B: 1 allocated, 1 freed
      create point  8 blocks / 1504 B
      call point    8 blocks / 1504 B
      env freed     7 blocks / 1448 B
      drop point    3 blocks / 344 B
    captured buffer 1032 B: 1 allocated, 1 freed
      end           1 block / 4104 B

`three_point_escaping.ruu`, `make()` returns the closure and `use()` binds and calls it:

    environment 56 B: 1 allocated, 1 freed
    captured buffer 1032 B: 1 allocated, 1 freed
      end           1 block / 4104 B

Both are now `LIVE total=1 bytes=4096` from `mtrack_live.so` with `dfree.so` at `fires=0`, and both
print the right answers. Before the closure half landed, the escaping one was 9 blocks / 5,240 B
(five captures then) with its environment and its captured buffer never freed anywhere in the run.

One limitation of the three points, stated because the escaping fixture shows it: the captured Vec
grows inside `make()`, and each growth frees the buffer it replaces, so the live count is already
falling before the drop. The create and call points are therefore only meaningful on a fixture whose
captured value does not allocate during the call; the drop point and the exit total are the numbers
that answer the question, and the reader's `never freed` is what it printed before the fix.

## What the counter cannot see: a use-after-free that frees each block exactly once

Measured while landing the bytes scope-end free, and stated here because it is a limit of every number
in this file rather than a footnote to one of them.

`examples/leak/bytesescape.ruu` frees nothing on its three escape cases, and that is correct: the block
escapes into a struct field, into a Vec, and through a return, so freeing it at scope end would leave
those holders pointing at freed memory. The fixture asserts 1 block a call stays live, and the control
case asserts 0.

The mutation that bypasses the reads-only proof - free a bytes binding whatever the reads are - produces
this:

    field / push / return   1 block a call -> 0 blocks a call
    program exit            0
    counter                 unknown_free=0 double_free=0

A silent use-after-free. The block is freed while a struct field, a Vec element and a caller's local
still point at it; nothing crashes, and the counter has nothing to say because each block is freed
exactly once - which is what a correct free looks like from the allocator's side. `double_free` counts a
free of a block that is already free, not a free of a block that is still in use, and no allocation
counter can tell those apart without a proof of ownership.

So the escaping cases are covered by a test and not by the counter: `tests/leak_bytes_scope.test.js`
asserts the withheld free as a count, and it is the only thing in this tree that would catch that
mutation. Every "clean" number in this file means "nothing leaked and nothing was double freed"; it does
not mean "nothing was freed while still in use", and it never will.
