# Two leak counters, and why one reading is never a verdict

Written after measuring the same programs with both counters in one run, at `edc66974` plus the three tuple-container commits. Numbers below are from one program, one machine, one run, `--backend=llvm`, release.

Those three tuple-container commits are not on main: they are the head of PR #132 (`fix/tuple-container-frees`, `e619d3c9`), so a reader who looks for these numbers at `edc66974` alone will not find them.

## What each counter counts

**`RUU_SITE_INSTR=1` (emitter site counters).** The backend gives every emitted `ruu_rt_alloc` (and the Vec allocators) a site id, increments the site's counter on allocation, and decrements it when the block is dropped at a site the free pass recognised. At exit it prints one line per site: `SITELIVE <id> total=<allocations> live=<allocated minus dropped>`.

It counts **only the blocks the emitter allocates through `ruu_rt_alloc` and friends** — struct blocks, tuple blocks, Vec blocks and buffers. It cannot see a string's character buffer, because the runtime allocates that itself.

**`tools/leak/mtrack_live.c`, preloaded.** Wraps `malloc`/`calloc`/`realloc`/`free`, tracks every live pointer in a hash table, and at exit prints `LIVE total=<blocks> bytes=<bytes>` plus one line per size bucket (`LIVE size=0 count=6000` means 6,000 live blocks smaller than 16 bytes; `size=99999` is the 4096-byte bucket).

It counts **only what goes through libc malloc**. It cannot see a `ruu_rt_alloc` block, because `ruu_rt_alloc` does not call malloc: `docs/BACKENDS.md` states it plainly — "Generated code allocates through `ruu_rt_alloc` rather than calling libc malloc directly, so the same `program.ll` assembles on 64-bit native targets and on wasm32".

## The reconciliation, line by line

Program: `struct SH { s: string }`, `fn build(a) -> SH { return SH { s: mk(a) }; }`, called in a 2,000-iteration loop, caller reads a scalar field. Both counters on in the same run:

    SITELIVE 0 total=2000 live=2000      # two aggregate blocks per call, neither ever dropped;
    SITELIVE 1 total=2000 live=2000      # which site is which is not needed for this argument
    LIVE total=6001 bytes=44986
    LIVE size=0 count=6000 bytes=40890   # string character buffers, all under 16 bytes
    LIVE size=99999 count=1 bytes=4096   # one static buffer, alive at exit in every program

There is no 16-byte bucket in the mtrack histogram, while the site counters report 4,000 live 16-byte blocks. The two are not disagreeing about one allocation: they are measuring two disjoint sets. The row is **2 aggregate blocks per iteration plus 3 small mallocs per iteration**, additive. Reporting either alone under-reports the other's class.

## Why they agreed on the shapes where they agreed

On the binding and destructuring fixtures (`tuple_local`, `tuple_call`, `destructure_call`, `struct_control`) the site counters read `live=0` and mtrack reads a flat `LIVE total=1` (the 4096-byte static buffer) at both 2,000 and 4,000 iterations. Both are correct: no aggregate block leaks and no malloc grows. They agreed because those shapes leak in neither class, not because the counters measure the same thing.

They diverge on every shape that leaks in one class only: a leaked tuple or struct block is invisible to mtrack; a leaked string buffer is invisible to the site counters. The container rows measured tonight (a tuple field, a Vec field, a returned struct with an owned field) leak in **both** classes, which is why both counters had to be on to see the whole size of them.

## The rule that follows

**A shape is clean only when it is clean in both counters.** A reading that names one instrument is a partial result, not a verdict. This applies to every leak claim in the repo, including the ones in commit messages.

## The one-funnel fix

Put the counter where the allocation happens, not around it. `ruu_rt_alloc` is the single funnel every aggregate block goes through; give it the same bookkeeping `mtrack_live.c` does (a live-block table, a total, and a size histogram), and print both classes from one place at exit. Then one number answers "how many blocks are alive, of which class, of what size", and no leak can hide in the gap between two tools that each see half.

Until that exists: run both. `RUU_SITE_INSTR=1` catches the emitter's blocks, `LD_PRELOAD=tools/leak/mtrack_live.so` catches the runtime's, and `tools/leak/dfree.so` catches the double free that a wrong free pass produces — which is the failure mode a leak count cannot see at all.

## Every line the instruments print

A reader meets these on stderr and has to know which one they are looking at, so each is quoted here
with the prefix its own source emits. `tests/leak_instrument_formats.test.js` reads this table and
the four sources and fails when they disagree, so a line cannot be added, renamed or dropped without
this list moving with it - the drift that produced this section was a doc quoting only the happy-path
lines while the failure lines, the ones a reader most needs to recognise, went unquoted.

| instrument | line | what it means |
|---|---|---|
| `mtrack_live.c` | `LIVE total=<blocks> bytes=<bytes>` | live blocks at exit, and their requested bytes |
| `mtrack_live.c` | `LIVE size=<bucket> count=<n> bytes=<n>` | one line per size bucket |
| `mtrack_live.c` | `LIVE SATURATED:` | the counter dropped insertions or truncated a probe chain; every number on that line is void |
| `mtrack_site.c` | `SITE cnt=<n> bytes=<n>` | one line per allocation site, with its backtrace |
| `mtrack_site.c` | `SITE TOTAL cnt=<n> bytes=<n>` | the sum over every site |
| `dfree.c` | `DOUBLE FREE ` | a block freed twice, with the pointer |
| `mprotect_uaf.c` | `MPROTECT_UAF fires=0` | a clean run: nothing touched a freed block, exit 0 |
| `mprotect_uaf.c` | `MPROTECT_UAF access-after-free at %p rip=%p ripoff=0x%lx in=%s sym=%s` | a read or write landed in a freed block, with the address, the instruction, the offset and the symbol; exit 4 |
| `mprotect_uaf.c` | `MPROTECT_UAF class=%s %s` | which kind of fault it was and why, printed before the block line |
| `mprotect_uaf.c` | `MPROTECT_UAF block base=%p size=%lu faultoff=%lu` | the block the fault landed in: its base, its requested size and the offset of the fault from it |
| `mprotect_uaf.c` | `MPROTECT_UAF alloc[%d] %p off=%p in=%s sym=%s` | one line per allocation that matches the faulting address, oldest first, with where it was taken |
| `mprotect_uaf.c` | `MPROTECT_UAF class=N no block matches this address` | the fault was in the arena but matches no block base: exit 3, and the shim, not the program, is what to look at |
| `mprotect_uaf.c` | `MPROTECT_UAF free of a pointer into the arena that is not a block base` | an interior or bogus free: exit 3 |
| `mprotect_uaf.c` | `MPROTECT_UAF double free (dfree.c is the instrument for this one)` | a block freed twice, reported and NOT fatal here, because dfree.c owns that case |
| `mprotect_uaf.c` | `MPROTECT_UAF arena mmap failed` | the shim could not map its arena: exit 3, nothing measured |
| `RUU_SITE_INSTR` | `SITELIVE <id> total=<n> live=<n>` | one line per emitted allocation site |
| `RUU_SITE_INSTR` | `SITEINSTR lost=` | inserts the table had to drop; anything but zero makes every live number a lower bound |
| `RUU_SITE_INSTR` | `SITEINSTR table rows=` | the table's own resident cost, printed last in each dump |
| `RUU_SITE_INSTR` | `SITEINSTR grow-failed cap=` | the table could not grow: a named error and a non-zero exit |
| `RUU_SITE_INSTR` | `SITEINSTR installed cap=` | the capacity the table installed |
