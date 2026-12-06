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
