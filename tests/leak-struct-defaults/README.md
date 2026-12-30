# What a struct field default costs

Two fixtures and one claim: a field declared `name: T = literal` may be omitted from a struct
literal, and omitting it costs the program nothing that naming it would not have cost.

    default_field_loop.ruu   let x = S { n: i as int32 };        s comes from its default
    named_field_loop.ruu     let x = S { s: "d", n: i as int32 };  nothing is omitted

Both build the same struct in a loop and read both fields, so neither can be folded away. The
fixtures take the iteration count as `argv[1]`, and each prints the accumulator it read, which is
the proof that the loop ran at the size asked for: `n + 0 + 1 + ... + (n-1)`, so 2,001,000 at
n = 2,000 and 8,002,000 at n = 4,000.

`tests/leak_struct_defaults.test.js` builds both and reads them with both counters and the
detector. The numbers below are from one machine, one run, host x86_64, `--backend=llvm
--cap=args`.

## The numbers

mtrack (libc malloc, which is where a string's character buffer lives):

    default_field_loop  n=2000  LIVE total=7 bytes=4226
    default_field_loop  n=4000  LIVE total=7 bytes=4226
    named_field_loop    n=2000  LIVE total=7 bytes=4226
    named_field_loop    n=4000  LIVE total=7 bytes=4226

The floor for this build is `LIVE total=1 bytes=4096` (a program that only prints "hi"), so the
residual is six blocks and 130 bytes of the `os::args` machinery, present once, in both shapes.

The emitter's site counters (`RUU_SITE_INSTR=1`), which is where the struct's own block lives:

    SITELIVE 0 total=2000 live=0      # n=2000
    SITELIVE 1 total=1    live=1
    SITELIVE 0 total=4000 live=0      # n=4000
    SITELIVE 1 total=1    live=1

Site 0 is the literal: allocated once per iteration and kept zero times. Site 1 is a one-off.

The detector:

    DFREE fires=0

## Why the numbers are what they are, and not zero

A default is a constant literal, so the fill allocates nothing: the string default is a pointer
into the program's read-only data, which the backend does not copy and must never free. The four
rows being identical is the claim. A row that moved between n = 2,000 and n = 4,000 would mean the
fill leaks per iteration; the default's rows differing from the control's would mean omitting the
field costs something that naming it does not.

## The two counters need two builds

`RUU_SITE_INSTR=1` at build time links a site table, and that table is allocated through libc
malloc. A run with both instruments on reports the site table in the malloc counter (8 blocks /
1,052,802 bytes rather than 7 / 4,226) and prints a site summary on stdout. Measured together, each
instrument reports the other one, so the test builds each fixture twice and never turns both on in
one run.

## What makes this file go red

Commenting out the fill in `compiler/semantic/checker.js` (`structLit`) fails all three tests here
and eight of the fifteen in `tests/struct_field_defaults.test.js`. That was checked, not assumed.
