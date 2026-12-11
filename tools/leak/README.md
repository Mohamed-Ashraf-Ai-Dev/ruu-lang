# Leak instruments

Two LD_PRELOAD shims. They are the only things that produced the block counts quoted for the
kitweb page work; without them a block number cannot be reproduced, so they live here.

## mtrack_live.c - live blocks and bytes

    cc -shared -fPIC -O2 -o mtrack_live.so mtrack_live.c -ldl
    node tools/leak/measure.mjs --preload=$PWD/mtrack_live.so --expect=<iterations> -- ./program <args>

Run it through measure.mjs, not through LD_PRELOAD by hand. The shim counts blocks; it cannot tell
whether the program ran, and a fixture that traps at startup reports a flat pair that is
indistinguishable from a clean shape. That has already happened once, to the person who wrote the
gate. measure.mjs refuses to print a number unless the program exited 0, the counter printed a total,
and the program echoed the iteration count it was given, so it prints

    blocks=<n> bytes=<n> exit=0 last="done <n> <acc>"

or

    REFUSED: <why>

and exits 1. A refusal is not a zero.

Interposes malloc, calloc, realloc and free. Every live region at exit is counted and summed by
requested size, printed on stderr by the shim as

    LIVE total=<blocks> bytes=<bytes>
    LIVE size=<bucket> count=<n> bytes=<n>
    LIVE SATURATED lost=<n> cap=<n>      (only when the side table filled)

A saturated line means the table had no room to record an allocation and the pair is not trustworthy
at that size: raise the size of the run down, or CAP in the shim. The gate turns it into COULD NOT
MEASURE EXACTLY rather than reading the pair.

READ THE `LIVE total=` LINE, NOT THE SUM OF EVERY LINE THAT CARRIES THOSE FIELDS. The histogram
repeats `count=` and `bytes=` per bucket, so a script that adds every line reporting them counts the
total twice. Measured: a shape leaking 1 block and 6 B a call at n=2000/4000 was read as 12 B a call
that way, and the doubled figure went into a report before anyone checked which line it came from.
The slope is (total at 2n - total at n) / n, and the total is the one line that starts `LIVE total=`.

A block is one allocation: one malloc/calloc/realloc result that has not been freed. Bytes are the
requested size, not the usable size. The size histogram buckets by 16 bytes under 4 KiB.

What it cannot see, and what it therefore cannot answer:
- memory obtained by mmap or from the OS any other way, stack, or static storage;
- whether a live block is a leak or something still reachable that the program never frees on
  purpose (globals, caches, font data loaded once). It counts everything alive at exit;
- which function allocated a block. That is mtrack_site.c's job;
- a single allocation that happens once and is never freed cancels out of a per-redraw figure,
  because that figure is the difference between two frame counts. A flat per-redraw figure is not a
  zero claim: a program can show 0 blocks per redraw and still hold every block it ever allocated.

## The floor: 1 block / 4,096 bytes

A program that allocates nothing of its own still reports one live block of 4,096 bytes. The
runtime reserves that block itself, so it is in every number these instruments print and it is not
a leak. The smallest program that shows it:

    fn main() {
      print("hi");
    }

built with `--backend=llvm --cap=args` and run under mtrack_live.c reports exactly

    LIVE total=1 bytes=4096

Read a report against that floor, not against zero. A shape at 1 / 4,096 has freed everything it
allocated; a shape at 2 / 4,100 has one live block of its own, 4 bytes over the reservation. The
difference is the measurement: subtract the floor before calling anything a residual, and say the
floor out loud in the same sentence as the number, so the next reader does not spend an hour
chasing a 4,096-byte leak that belongs to the runtime.

## An assertion must compare against a source of truth the code under test cannot mutate

Two views of the same block are one view. A row that frees a block and then checks that two names
still agree about it is checking that both names point at the same released memory, and it reads
clean while the memory is gone. That has happened twice here, in two different rows, and both times
the number that moved was the accumulator rather than the bad counter.

An assertion compares against something the code under test cannot change: the string literal, the
bytes that should be there, a checksum of them, the iteration count the caller passed in. Another
name for the same pointer is not that. `u != s` reads clean on a released block; `s != "7-owned"`
does not.

Write the assertion that way first, then ask what would make it red, then make that thing happen -
the decoy allocation, the wrong free, the broken tree. A row whose bad counter cannot be turned red
by the defect it is standing in front of is a row that has not been written yet.

## A green line is not a run: the five shapes to look for

Everything on this page is a number a person has to trust. The failure mode that cost this project
the most time is not a wrong number. It is a thing that did not run, reporting success in the same
shape as a thing that did. Five instances, all of them read as green by a reader and by a grep:

1. A tag gate that checked the conditions attached to a trigger and never checked the trigger.
2. A callwatch test that grepped for its string in the wrong file, so it could not fail.
3. A suite that reported `0 pass 0 fail`, exit 0: nothing ran, and the summary was still tidy.
4. A guard that computed its file list from a glob covering 39 of 455 test files and reported clean
   while a stale assertion sat red in a file it never opened.
5. A skipped test, which prints as `ok N - <name> # SKIP <reason>`: an ok line, green-shaped, so
   `# pass` sat one below `# tests` and nothing named the test that did not run.

What to look for before calling a run green:

    ok 7 - some test # SKIP reason        <- ok, but nothing ran; the name is what matters
    # tests 570   # pass 569              <- the missing one is named above, or it is not named
    # pass 0   # fail 0                   <- exit 0 and no test executed
    0 failures over a selection you did not compute   <- the selection is the claim, not the result

The guard prints the skipped tests by name for exactly this reason (a866326), and its batch line
carries the skipped count beside tests, pass and fail. A skip that a reader cannot mistake for a pass
is the whole requirement; a count alone says something did not run without saying what.

## dfree.c - a block freed twice

    cc -shared -fPIC -O2 -o dfree.so dfree.c -ldl
    LD_PRELOAD=$PWD/dfree.so ./program

Interposes malloc, calloc, realloc and free, tracks the live set, and prints

    DFREE fires=<n>

on stderr at exit, plus one `DOUBLE FREE <ptr>` line per fire. A free of a pointer that is not
currently live is a fire. It tracks the live set rather than the history of frees on purpose: the
next malloc hands out a freed address all the time, and a history of freed pointers would call that
reuse a double free. Its two controls live in tests/dfree_detector.test.js - a program that frees
twice must fire, a thousand malloc/free pairs must report zero - so a green run means the shim is
working rather than merely quiet.

A leak figure from mtrack_live.c without a `DFREE fires=0` from this shim beside it is half an
argument: a change that frees a block twice can lower a live count.

## mtrack_site.c - live blocks per allocation site

    cc -shared -fPIC -O2 -o mtrack_site.so mtrack_site.c -ldl
    setarch $(uname -m) -R env LD_PRELOAD=$PWD/mtrack_site.so MTRK_LO=1 MTRK_HI=100000000 ./program

Same interposition, plus a backtrace per allocation, hashed into a site table. At exit it prints one
`SITE cnt=<blocks> bytes=<bytes> bt=<backtrace>` line per site that still holds live blocks.

Two things to know before believing a total from it:
- The size window defaults to 33..1024 bytes, so with defaults it silently ignores large buffers.
  On the kitweb page the default window reported 61 blocks per redraw for a leak the live tracker
  measures at 175, and its own site sum agreed with itself. Always pass MTRK_LO=1 MTRK_HI=100000000.
- Symbols must be in the binary (the compiler keeps them with RUU_KEEP_SYMS=1) and ASLR must be off
  (setarch -R), or the same allocation site hashes differently between two runs.

The tables are fixed: 2^21 live blocks, 20000 sites, 14 frames per backtrace. Beyond those the
counts undercount without saying so.

## Comparing two runs

The per-redraw figure is (live at N frames - live at M frames) / (N - M) on the same binary and the
same build mode. Debug and release are not comparable: debug allocates roughly 1.6x the blocks and
8x the bytes for the same program.

## livelog.c - the order of allocations and frees

    cc -shared -fPIC -O2 -o livelog.so livelog.c -ldl
    LD_PRELOAD=$PWD/livelog.so ./program 2>events.log

Same interposition as mtrack_live.c, but it writes one line per event instead of a total at exit:

    M <bytes> <live blocks> <live bytes>      malloc
    C <bytes> <live blocks> <live bytes>      calloc
    R <bytes> <live blocks> <live bytes>      realloc
    F <bytes> <live blocks> <live bytes>      free

mtrack_live.c answers "how many blocks are alive at exit", which cannot tell a block freed at a drop
point from one that was never allocated or one the runtime frees during teardown - all three end at
the same total. This shim answers "in what order", so a drop point is a fact about the run: the
free appears before the allocations that follow it. Read the log in order; the totals are only the
summary. Its controls live in tests/livelog_detector.test.js.

points.mjs reads the three points a closure's drop is judged at out of a log, so the numbers are not
read off by eye:

    node tools/leak/points.mjs events.log --env 56 --buffer 1032

`create` is the live count at the closure environment's allocation, `call` is the count just before
that environment is freed, and `drop` is the count after the captured buffer is freed - the last of
the closure's own frees. A program that never frees the environment reports `never freed` rather than
a number that would read like a drop. Its controls live in tests/livelog_points.test.js, and they are
why it is not an exit-total reader in disguise: a log with work after the drop separates the two, and
an exit-total reader reports 5 blocks where the drop is 4.

The two fixtures it reads are in tools/leak/fixtures/: three_point_nonescaping.ruu, whose closure is
dropped at a function's return, and three_point_escaping.ruu, whose closure is returned to its caller.

What it cannot see, and what it therefore cannot answer:
- memory from mmap or any other route to the OS, stack, or static storage;
- blocks allocated before the shim loaded, and blocks whose usable size is outside
  [MTRK_LO, MTRK_HI] (defaults 1 and 1048576). A window can hide a leak; say which window a figure
  came from;
- requested sizes: sizes here are malloc_usable_size, which is larger than the request, so one
  block reads 24 here and 16 in mtrack_live.c. Do not compare byte figures between the two;
- whether a block is a leak, and which function allocated it (mtrack_site.c);
- a double free or a use after free (dfree.c). A second free is counted as another free;
- program statement order strictly: it logs interceptor order, which is program order for a
  single-threaded program and is not for a threaded one;
- anything after the flush. Lines are buffered and written at exit, so a program that calls _exit
  or dies on a signal loses the tail of its log.
