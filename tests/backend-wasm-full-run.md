# backend-wasm.test.js does not finish when the whole file is registered

A record, not a test. Written because "we ran the wasm suite" quietly becomes true if nobody
writes down that this file has never completed in one pass.

## What happens

`node --test --test-concurrency=1 tests/backend-wasm.test.js` at 3cf58d4 emits `ok 1`, `ok 2`, `ok 3`
and then nothing. The child process stays alive and **sleeping**: its utime climbs about 0.19 s of
CPU per 65 s of wall clock, roughly 0.3% of one core, with no live `zig` child and no sibling `node`
doing work. `--test-force-exit` makes no difference. So it is a wait on something that only exists
when all 51 tests are registered, not a slow test and not a spin.

## What the tests themselves do

Same tree, host, wasm toolchain present, zig 0.17.1, tests selected with `--test-name-pattern`:

| selection | result | duration |
| --- | --- | --- |
| `target=html` (test 4 alone) | 1 test / 1 pass / 0 fail, full summary | 5.28 s |
| `reactor\|target=html` (tests 2 and 4) | 2 / 2 / 0, exit 0 | 11.82 s |
| `reports itself\|reactor\|located refusal\|target=html\|fib` (tests 1-5) | 5 / 5 / 0, exit 0 | 24.76 s |

Two things follow. The self-contained-page test, the one that looked like the stall, passes on its
own in 5.3 s and is not implicated. And after the single-test run the process does **not** exit by
itself: the summary is printed and then it sits in `ep_poll`, so that test leaves an open handle
behind. That is a separate small defect in the test, not in the page it generates.

`tests/backend-wasm-canvas.test.js` is unaffected: 2 tests / 2 pass / 0 fail, 77.2 s, full summary.

## Hypothesis, not a finding

The child is waiting on a lock or a resource that the earlier tests take and do not release. The
cheapest candidate to rule out first is a zig cache lock (the emit path shells out to zig); after
that, a WebAssembly instance or memory kept alive by the reactor test. To check: run the full file
minus tests 1-3 by pattern, then add them back one at a time, and watch `ls ~/.cache/zig` locks and
the child's wchan while it waits.

Until then: 46 of the 51 tests in this file have never run in one pass. Do not report the file as
green, and do not report it as red either. Run it in pattern groups and say which groups ran.

## Correction (host run, 2026-12-07, tree 0ee55ff)

Both halves of the first section were wrong. The file does not stall, and its tests have run in
one pass.

Measured: `node tests/backend-wasm.test.js`, host, zig 0.17.1, a fresh `ZIG_GLOBAL_CACHE_DIR`,
every `spawnSync` logged with a timestamp through a `NODE_OPTIONS=--require` wrapper kept outside
the tree. 51 tests, 51 pass, 0 fail, 0 cancelled, 0 skipped, `duration_ms` 901606 (15.0 minutes).
The conformance sweep (test 10, 234 programs run, fs programs skipped) took 632.6 s of that; the
next longest test took 32.4 s.

What looked like a stall: `ok 1`-`ok 3` print at 37 s, then `ok 4` through `ok 51` all print in
the same second, at the end of the run (865 s later). Nothing is printed for 14 minutes because
the results of tests 4-51 are held until the file ends, not because anything is waiting. During
those minutes the child is busy: `zig cc` and `program.mjs` start every 1-3 s. A run capped at
120 s (the shell limit here) cannot see past test 3, which is how "stalled" got written down. Do
not read the file as hung before 15 minutes.

Ruled out by experiment: a zig cache lock (fresh cache per run, zig is compiling the whole time),
the reactor test (tests 1-9 with it pass together in 55 s), the conformance sweep as the cause
(`RUU_SWEEP_SHARD=0/242` still shows only 3 results at 112 s, because tests 11-51 take minutes).
`--test-timeout` applies to the whole file, not to a test.

Open, and not explained: why the report lines for 4-51 are withheld until the end. The data fits
the long synchronous sweep (one `spawnSync` loop, 10.5 minutes) keeping the event loop from
flushing results behind the first async test, but that is a hypothesis; it has not been tested by
making the sweep async or sharded. Until it is, a file that is killed part-way prints `ok 1`-`ok 3`
and reads as three passes. Treat any partial output from this file as incomplete.
