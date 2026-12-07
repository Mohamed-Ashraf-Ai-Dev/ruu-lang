# Leak instruments

Two LD_PRELOAD shims. They are the only things that produced the block counts quoted for the
kitweb page work; without them a block number cannot be reproduced, so they live here.

## mtrack_live.c - live blocks and bytes

    cc -shared -fPIC -O2 -o mtrack_live.so mtrack_live.c -ldl
    LD_PRELOAD=$PWD/mtrack_live.so ./program

Interposes malloc, calloc, realloc and free. Every live region at exit is counted and summed by
requested size, printed on stderr as

    LIVE total=<blocks> bytes=<bytes>
    LIVE size=<bucket> count=<n> bytes=<n>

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
