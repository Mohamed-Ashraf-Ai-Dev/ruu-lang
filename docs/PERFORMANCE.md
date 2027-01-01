# Ruu performance

Current benchmark state of the js backend and the interpreter, against plain
Node.js and C. Everything on this page is **host-verified** on one machine by
`bench/run.mjs` (checksums cross-checked across all four implementations);
nothing here is device-tested.

## How it is measured

- Host: Linux x86_64, node v22.23.5, C baseline compiled with `gcc -O2`
  (the documented toolchain is zig cc; zig was unavailable on this machine,
  so gcc stands in and is labeled as such).
- Wall-clock milliseconds per process, **min of 5 runs**. Process startup is
  part of each number; the startup rows below let you subtract it.
- The interpreter row includes the check+lower+optimize front end
  (measured separately: ~230 ms for a trivial program) and always runs the
  quick size, so it is not compared against the full-size columns.
- Every implementation of a kernel prints the same `RESULT` checksum; the
  suite fails if they disagree.

Reproduce: `node bench/run.mjs` (see bench/README.md).

## Results (full size)

Measured on the tree at `a046a2d` plus the two changes below, one host
(node v22.23.5, linux/x64, 5 reps, min), C is gcc -O2. Throughput on this host
moves by up to 30% between sessions, so compare the ratio columns across
sessions, not the millisecond columns.

Startup floor on this host: bare `node -e` 17 ms, a built ruu-js "hello"
65 ms, a C binary ~1 ms.

| kernel | size | ruu-js | node | C (gcc -O2) | ruu-js / node | ruu-js / C |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| fib | n=32 recursive | 158 | 34.0 | 2.7 | 4.6x | 59x |
| strings | 200,000 appends | 124 | 44.3 | 7.0 | 2.8x | 18x |
| json_roundtrip | 20,000 objects (1.26 MB) | 308 | 43.6 | 13.3 | 7.1x | 23x |
| sort_int | 300,000 int64 | 207 | 121 | 27.9 | 1.7x | 7.4x |

Minus startup (ruu-js ~65 ms, node ~17 ms, C ~1 ms), the work-only ratios are
fib 3.4x node / 45x C, strings 1.5x / 10x, json 6.6x / 20x, sort 1.4x / 6.5x.

Interpreter (quick sizes, wall including ~230 ms front end): fib(n=22) 286 ms,
strings(n=20k) 331 ms, json(n=2k) 10,945 ms, sort(n=30k) 434 ms. Against the
js backend at the same sizes that is ~3x slower on fib/strings/sort and ~50x
slower on the json kernel (the interpreter executes the match glue around
`json::` calls itself).

sqlite_crud: Node baseline 33 ms wall for 5,000 rows. The Ruu side type-checks
but cannot run on the interpreter or js backend (`sql::unsupported_backend`);
a native run is pending a zig toolchain.

## Ruu against C on a tight arithmetic loop (18 Dec 2026)

`bench/vs_c.mjs`. This exists because a figure was quoted without one: on 18 Dec
"Ruu costs 10.4x the same arithmetic that C does in a tight loop" was told to the
user, and no file in this tree produced or checked it. Two kernels now do, one
integer and one float, because those are different claims with different ratios.

- Work timed: the loop only. `arith_int` is two independent Park-Miller LCG
  chains; `arith_float` is multiply, add, compare, subtract, accumulate. No
  calls, no allocation, nothing read or written but the loop's own variables.
- Iterations: 20,000,000 for the pinned run (`--quick`), 200,000,000 full.
- C side, two baselines: `gcc -O2` is the stand-in `bench/run.mjs` uses, and
  `zig cc -O2` is the same C toolchain the llvm backend links with. Neither uses
  `-ffast-math`, so the float kernel compares the same IEEE operations.
- Ruu side: `ruu build --backend=llvm` for the native column, `--backend=js` on
  node for the js column.
- Whole-process wall time, min of 3, startup not subtracted.

| kernel | iterations | gcc -O2 | zig cc -O2 | ruu native | llvm/gcc | llvm/zigcc | ruu js | js/C |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| arith_int | 20,000,000 | 65.4 ms | 60.3 ms | 57.2 ms | **0.88x** | **0.95x** | 531 ms | 8.12x |
| arith_float | 20,000,000 | 30.2 ms | 47.6 ms | 54.3 ms | **1.80x** | **1.14x** | 263 ms | 8.72x |

Checksums agree on every implementation: `304584` for arith_int, `9668693503984`
for arith_float. The ratio guard - a test that pins these bands and would go red if the backend
drifted toward 10x C - follows in its own change with an `OWN_JOB` entry, because a file in
`tests/` joins the required PR pool by filename and a wall-clock ratio on a shared runner flakes.

**One host, and the ratio moves with the C compiler.** These are five runs of the
same two loops on the same box with different C baselines (`gcc -O2`, `zig cc
-O2`, `gcc -O3`), min of 5: integer work came out **0.79x-0.95x** of C, float
work **1.14x-1.84x**. So the integer result is "at parity with C" rather than
"faster than C": the fastest and slowest C baselines are 12% apart and Ruu sits
inside that spread. The float result depends almost entirely on which C compiler
is the baseline - 1.14x against the toolchain Ruu itself links with, 1.80x
against gcc -O2, which is 50% faster than zig cc on this loop. Nothing here has
been measured on a second machine; the nightly suite walk runs this test on an
ubuntu-latest runner and prints the same table, and until that record exists
these are one host's numbers and are labeled as such.

**The baseline moves, so the range is the claim.** The same `gcc -O2` binary read 30.2 ms and
51.4 ms for the same float kernel on the same host an hour apart - a seventy per cent swing in the
denominator - while the integer kernel stayed at 0.80x-0.93x across the same two runs. So the float
column is good to a factor and no single float ratio should be quoted to two decimals; the range is
the measurement and the millisecond columns are not. That is also why the pinned bands are wide
(`llvm/c` under 4x on float): the denominator, not the Ruu side, is what moves.

**Startup, and why the iteration count is part of the claim.** The js column
pays ~65 ms of process startup against ~1 ms for a C binary. At 20,000,000
iterations that is ~12% of the js number and under 0.2% of the C number, which is
why the ratio is reported at this size and not at a smaller one - at 2,000,000
iterations the same js run would be about a third startup, and the ratio would be
describing node's boot rather than the loop. The interpreter column, asked for
with `--with-interp`, is 100x+ (6034 ms and 7361 ms on these two kernels, 89x and
244x C) and is not comparable to either.

**Why the integer loop is at parity: two codegen decisions, from the disassembly.** Both binaries
were dumped with `objdump -d` and the loop located by the 48271 immediate. Ruu carries a checked
add per addition - `cmp $0x7ffffffe` then `cmove`, a clamp where the language says a trap - and
gcc emits a bare `lea`. Ruu unrolls the body; gcc keeps it rolled. So the checked arithmetic costs
instructions and the unroller buys back roughly the same amount, which is what 0.79x-0.95x of C
looks like. The split between the guard's cost and the unroller's gain is NOT measured, and cannot
be without a build that omits the checks: `ruu build` has no such flag, and by ruling it should
not - checked arithmetic is part of what the language promises, so there is nothing to buy back by
letting a loop wrap. A cheaper guard or better instruction selection is the honest direction if the
cost ever matters. One hazard for whoever looks next: the unrolling is not free - four copies of a
14-instruction body is 56 instructions where gcc has 14, and on a large function that is
instruction cache rather than throughput. If the emitter unrolls by a fixed factor regardless of
body size, nobody has measured what it costs in code size.

**The correction, stated plainly:** 10.4x is not the native backend. On this host
and these two loops the native backend is at parity with C on integer work
(0.79x-0.95x) and between 1.1x and 1.8x on float work depending on the C
baseline. The reason for the integer result was not isolated: the emitted IR
carries a real `urem i64 ..., 2147483647` on both sides, so it is not a strength
reduction at the IR level, and the difference is somewhere in the two back ends'
codegen for that loop. The ratio is measured; its cause is open. 10.4x is the
order of the **js backend** on a tight loop (7.4x-8.7x here), and the interpreter
is far past it. So the honest sentence is "native at parity to 1.8x of C
depending on the baseline, js backend 7-9x C, interpreter 100x+" - and the number
that was told to the user described the js backend, not the one his apps ship on.

**Where the pin runs.** `tests/bench_vs_c_ratio.test.js` is in the nightly suite
walk (which walks every `tests/*.test.js`) and is deliberately **not** a required
PR check: a wall-clock ratio on a shared runner flakes, and a required check that
flakes is a required check somebody disables, at which point the pin is gone. The
bands are wide on purpose (they catch an order-of-magnitude codegen change, not a
percentage) and the table prints whether it passes or fails.

## Where the js backend's time goes (measured by ablation)

Ablations were applied to the *generated* program only, as measurements, never
to shipped code; each ablated variant still printed the correct checksum.

**fib(32)** — 283 ms wall total:
- as emitted (BigInt everywhere, per-call tracking): ~193 ms of work
- Number arithmetic with the same checked traps (`ckN`): ~98 ms (**2.0x**)
- also without `enterCall`/`jenter`/try-finally/`leaveCall` per call: ~33 ms (**1.4x** more)
- also without the checks (the Node floor): ~24 ms

**json_roundtrip (20k objects)** — 744 ms wall, phases: build 26 ms,
parse ~200 ms, walk ~315 ms, stringify ~90 ms.
- The walk's dominant cost is one **deep clone of the entire parsed document**
  when matching `Ok(v) =>` on the parse result: removing just that clone takes
  the walk 315 ms → 81 ms (**~235 ms, 74% of the phase**). Removing the
  per-element clones (`some(item) =>` bindings) takes it to ~40 ms.
- parse of a float-heavy document pays `keepRaw` twice per float
  (two regexes + two BigInt parses): ~8 ms per 20k floats.
- `json::stringify`: ~90 ms for the same tree (Node: ~20 ms).

**sort_int (300k)** — 414 ms wall, phases: LCG fill 103 ms, sort 141 ms,
checksum 51 ms.
- BigInt→Number on the fill/checksum loops plus direct push: 361 ms → 260 ms
  wall (**1.4x**).
- The `R.ref(() => get, (x) => set)` closures and the `jrecord` undo closure
  allocated per `Vec::push` cost **nothing measurable (~1-2%)**; V8's escape
  analysis removes them. Not worth optimizing.
- The sort itself (BigInt comparator, 141 ms) is already at parity with
  Node's `Array.sort` with a JS comparator (~150 ms); both lose ~4x to C's
  qsort. A comparator-free path (e.g. numeric TypedArray sort when the
  element range allows) is the only remaining lever there.

**Built-artifact startup** — a compiled ruu-js program spends ~40 ms over
bare node before `main` runs (56 ms vs 13-15 ms for `node -e 0`, one host, one
session): ~26 ms parsing and evaluating the ~3,700-line `ruu-runtime.mjs`
plus the program, ~14 ms of runtime init and entry. An earlier session put
the same gap at ~68 ms; host throughput moves between sessions, so treat
that as the upper bound. This dominates short CLI runs.

## Concrete hooks for the core agent

Ordered by measured impact. Files named are core-owned; no changes were made
to them here.

1. **Match bindings on owned values should move, not deep-clone**
   (`compiler/backend/js.js`, `R.clone` in `compiler/backend/runtime.js`).
   Matching `Ok(v) =>` on a freshly produced, last-use value currently emits
   `R.clone(...)`, a recursive deep clone of the whole value. On the json
   kernel this alone is ~30% of total runtime. A last-use/move analysis, or a
   borrowed-match form, removes it outright.
2. **Number fast path for small integer types** (`compiler/backend/js.js`).
   `int32`/`uint32` (and provably small-range uses of wider types) currently
   lower to BigInt plus `addB`/`mulB`/`remB` calls per operation, and function
   arguments are passed as BigInt and re-converted. Emitting Number locals
   with `ckN`/`mulN` checked ops measured **2.0x** on fib and **1.4x** on the
   sort fill loop. The `ckN`/`mulN` runtime helpers already exist.
3. **Cheaper per-call bookkeeping** (`compiler/backend/js.js`).
   `enterCall` + `jenter` + try/catch/finally + `jexit` + `leaveCall` on every
   function costs **1.4x** on fib even after the BigInt fix. For functions
   with no `defer`/`atomic` and no need for a Ruu-level stack trace, this can
   be elided or made lazy (capture the call path only when a trap fires).
4. **Lazy stdlib loading for built artifacts** (`compiler/backend/js.js` /
   runtime emission). ~40 ms fixed start-up per process, ~26 ms of it parsing
   and evaluating the runtime; loading only the namespaces a program imports
   would cut most of that for CLI tools. The worker that runs `main` is not
   part of the problem (measured below: about 2 ms).
5. **`std/json.js` parse**: the two cheap wins that were listed here (the
   `String(f) === raw` fast path in `keepRaw`, and a `Set` instead of
   `keys.includes(k)` for duplicate keys) are landed in the runtime copy; see
   "the two copies of json are one implementation again" above.
6. **Comparisons that don't need `deepEq`** (`compiler/backend/js.js`): the
   generated `some`/`none` matching on `json::get`/`json::at` results goes
   through `R.deepEq(null, x)`; a reference/`=== null` check suffices there
   (small, ~10% of the json walk).

## Second pass, 5 Dec 2026 (tree a046a2d)

### Landed: `len()` no longer builds an array

`R.len` counted characters with `[...x].length`, which materialises an array of
every code point: 1.58 MB of array for the strings kernel, on one call.
It now answers `x.length` when the string holds no surrogate at all, and counts
by hand otherwise (a high surrogate only pairs with a following low one, so
lone surrogates still count as one character).

| kernel | before | after |
| --- | ---: | ---: |
| strings (200k appends) | 177 ms | 141 ms (-20%) |
| json_roundtrip | 353 ms | 348 ms |

Verified against `[...x].length` on empty, ASCII, Arabic, emoji, lone high and
lone low surrogates, mixed runs, and a 100,010-character string (3.8 ms).

### Landed: per-call bookkeeping without two calls per frame

The depth counter is now touched in place (`if (++R.calls.depth > 10000)
R.stackTrap(w); R.calls.last = w;` on entry, `R.calls.depth--` in the finally)
instead of through `enterCall`/`leaveCall`, and a program that contains no
`AtomicBlock` at all no longer pays `jenter`/`jexit` per call: with no atomic
block the journal is always null, so both are no-ops. `enterCall`/`leaveCall`
remain, on the same counter, for the closure wrapper.

| kernel | before | after |
| --- | ---: | ---: |
| fib n=32 | 162 ms | 155 ms (-4.3%) |
| fib32 (uint32 return) | 138 ms | 131 ms (-5.1%) |
| strings | 119 ms | 121 ms (noise) |
| json_roundtrip | 315 ms | 313 ms (noise) |
| sort_int | 222 ms | 221 ms (noise) |

The ablation ceiling for this slice is 12-16% on fib, measured by deleting the
whole bookkeeping block from the generated file. Most of the difference is the
try/finally that unwinds the counter on every exit path, including a `return`
out of an expression-position block; removing it is not on the table, so 4-6%
realised is the honest number. A third piece, dropping the `catch ($return)`
clause for functions with no return inside an expression-position block, was
written and reverted: it silently stopped those returns from throwing
RuuReturn, and `examples/csv_report.ruu` then printed nothing instead of its
report. That piece stays out unless the proof can be made reliable.

### Measured: the worker is nearly free, and re-exec is not the cheaper route

Every built js artifact runs its `main` in a `worker_threads` worker
(`runEntry`, `resourceLimits: { stackSizeMb: 256 }`), because the 600-locals x
6000-deep test needs a stack far past the main thread's ~1 MB.

Hello-world artifact, minimum of 5 interleaved runs, one host:

| shape | wall |
| --- | ---: |
| `node -e 0` (bare boot) | 13-15 ms |
| artifact on the main thread, in-process | 54-58 ms |
| artifact through the worker (shipped shape) | 53-58 ms |
| artifact through a `spawnSync` re-exec of `process.execPath --stack-size=262144` | 108-111 ms |

The worker costs about 2 ms over the main thread: V8 shares its compilation
cache across isolates in one process, so the worker's second parse of
`ruu-runtime.mjs` is nearly free. A re-exec costs +50 ms instead: two process
boots and two cold parses, with no cache to share. `v8.setFlagsFromString
('--stack-size=...')` does not resize the main thread's stack (a 50,000-deep
recursion still throws `RangeError` after it), so an artifact cannot give
itself a bigger stack without a second process or a worker.

On the kernels the whole difference is start-up: strings 117 ms in the worker
vs 166 ms through the re-exec (-42%), fib(32) 151 vs 202 ms (-34%), and each
gap equals the hello-world start-up gap, so no compute difference between the
two shapes is detectable.

Start-up floor for hello world, ~56 ms: 13-15 ms node boot, 26 ms parse and eval
of the runtime plus the program (measured by importing the artifact without
running `main`), ~14 ms runtime init and entry.

This corrects an earlier entry on this page, which put the worker at ~30 ms
of start-up and ~1.5x on allocation-heavy work. That was measured on the
pre-fix tree: the allocation cost was the `len()` array and the per-call
bookkeeping, both fixed above, and the start-up part came from a main-thread
shape that did not load the full runtime. The worker stays.

Running on the main thread when the call graph is acyclic is **not sound**:
`conformance/programs/119_cons_list_linear.ruu` and `122_cons_list_shapes.ruu`
build 50,000-deep cons lists, and the runtime's recursive walks over a value
(`clone`, `show`, `deepEq`) exhaust a 1 MB stack even though the call graph has
no cycle. With that gate in place those two programs trap `[stack]` where the
interpreter prints results (2 MISMATCH of 104 cells); with the gate removed
they pass. A sound version needs iterative walks over deep values first; the
re-exec alternative is measured above and costs 50 ms of start-up, so it is
not the cheaper route either.

### Measured: what the landed slices are worth, interleaved

A before/after in one session on one host: the baseline tree (a046a2d) and the
current tree, each run twice, alternating, minimum of the two runs per tree.
The Node and C baselines come from the same runs, so the ratios are
same-session and not stitched from different days.

| kernel | baseline | current | change | js/node | js/c |
| --- | ---: | ---: | ---: | ---: | ---: |
| fib n=32 | 170 | 153 | -10.0% | 4.85-5.30x | 58-60x |
| strings (200k appends) | 141 | 118 | -16.3% | 2.71-2.76x | 17.4-17.7x |
| json_roundtrip (20k objects) | 319 | 316 | -0.9% | 6.98-7.69x | 21.4-22.8x |
| sort_int (300k) | 220 | 217 | -1.4% | 1.64-1.69x | 7.50-8.25x |

The `len()` fix and the per-call bookkeeping change are what move fib and
strings. json and sort do not move at full size: the mirror fix is worth
-3.9% on the json kernel measured on its own, which is inside the noise of a
full-kernel run. Node's own times moved up to 15% between the two pairs, which
is why the ratios are ranges across the two pairs rather than one number.

The "Results (full size)" table at the top of this page is from an earlier
session and is not comparable with this one; use that table only for its own
internal ratios.

### Landed: the two copies of json are one implementation again

The json implementation exists twice: `std/json.js` is what the interpreter
registers, and `compiler/backend/runtime.js` carries a copy because a built js
artifact cannot import the std module tree. The copy had drifted, in two ways
a program could feel:

- duplicate-key detection in `object()`: `std/json.js` used a `Set`, the
  runtime copy used `keys.includes(k)`, which is O(keys^2) per object. On a
  wide object that is quadratic, and the interpreter and the artifact were
  parsing the same document at different costs.
- `keepRaw` had no `String(f) === raw` fast path in the runtime copy, so every
  float paid two regexes and two BigInt parses before the exact comparison.

Both were fixed toward `std/json.js`, and the runtime copy's core is now the
same text as `std/json.js` apart from the names it has to spell differently
(`jsonParse` for `parse`, and so on). Measured on the json kernel, same host,
interleaved, min of 5: **311 ms before, 299 ms after (-3.9%)**.

`tests/json-mirror.test.js` guards it: it extracts both cores, maps the
runtime names onto the std names, drops comment-only lines, and fails with
both paths, the code line and both texts when they differ. It also compares
the two `json::*` native lists. Verified by injecting the old `keys.includes`
into the runtime copy: the test failed at code line 51 naming both files, and
passed again once restored.

### Measured: the small-int call-site hook is neutral

Emitting Number arguments for callees that convert their parameters to Number
(and extending that conversion to directly recursive functions) changed fib(32)
from 188-190 ms to 185-190 ms: no gain. The floor for the same semantics in
plain JavaScript is 87-94 ms for BigInt returns and 102 ms with the checked
helpers, so the remaining fib time is BigInt boxing and per-call bookkeeping,
not argument conversion.

### Measured (not shipped): what is left in json, and one trap

Profile of `json_roundtrip` on the fixed tree (~330 ms of work): GC 89 ms,
`clone` 36, `jsonWrite` 25, parse `value()` 19, `jsonNumToDec` 14, `object()`
12, `array()` 7, `number()` 7, `jsonQuote` 5.

The json parser and printer exist twice: `std/json.js` for the interpreter,
and a copy in `compiler/backend/runtime.js` that built artifacts carry. A
change to one does not reach the other, so measure on the artifact the shipped
copy lives in, and `tests/json-mirror.test.js` now fails when the two diverge.

Ablations on the built artifact, as measurements only (checksums not
preserved, so none of these is shipped):

- `clone()` made a no-op: 301 -> 262 ms (**-13%**). That is the ceiling for
  any copy elision, and the clone is semantically required while the parsed
  document is still live (`json::at` aliases it). Not attempted: it needs an
  escape or immutability analysis, and getting it wrong means silent
  aliasing.
- `jsonQuote` fast path (return the slice when there is no escape, control
  character or surrogate): **-2.7%**. Cheap and safe, kept for whenever json
  is next in scope.
- `jsonParse` `string()` fast path (find the closing quote, one regex test on
  the slice, else the character loop): **-0.3%**, i.e. nothing.
- Trap: a naive version of that fast path, gated on
  `text.indexOf('\\', start)`, scans from the current token to the end of the
  1.26 MB document once per string. The kernel went **3.4x slower (990 ms)**.
  Any `indexOf` on the document must be bounded to the current token.

The contained json wins are ~3% (`jsonQuote`). The 13% needs the escape
analysis, or a different `Json` representation (immutable tagged nodes with
structural sharing).

### Proposal (not pursued at 0.7.0): a Number representation for `int64`/`uint64`

`int64`/`uint64` values are BigInt everywhere: arithmetic goes through
`addB`/`mulB`/`remB`, and a `fib(32)` return box is the remaining cost after
the bookkeeping fix. A Number representation (Number while the value is
exactly representable, BigInt past 2^53) is the lever that would move fib. It
is not a patch: it changes value representation across the runtime and every
stdlib signature, so it belongs in a later release. Written down here so the
measurement is not lost.

## The drawing path, 26 Dec 2026 (apps/naql, branch app-naql)

What a person feels as "the language is slow" in a Ruu app is the CPU rasterizer, and inside it one
shape. Measured with the app's own `ui.ruu` on the host, using the build line `apps/naql/shots.ruu`
already documents (`--backend=llvm` through zig, `--android-gfx`, 1080x2400, min of 5, one 1-vCPU
box). An emulator cannot boot on that box, so treat the ratios as the result and the absolute
milliseconds as box-local:

| primitive or frame | before | after |
| --- | --- | --- |
| clear, full screen (2.6 Mpx) | 1 ms | 1 ms |
| `fill_rect`, full screen, opaque | 0-1 ms | 0-1 ms (2.6 Gpx/s) |
| `fill_round_rect`, card, opaque | 0-1 ms | 0-1 ms |
| `depth::shadow` 1000x300, 6 layers | 67 ms | 3 ms |
| `depth::raised` 1000x400, one card | 92 ms | 5 ms |
| the home screen, one full frame | 281 ms | 35 ms |
| the exit screen, one full frame | 178 ms | 22 ms |

The cause: `fill_round_rect`'s exact interior fast path was gated on `alpha(color) == 255`, so a
translucent rounded rect - which is what every shadow layer is, since the language has no blur
primitive - fell through to the whole-rectangle float64 distance field with a `plot()` per pixel
(an FFI get, a language-level blend, an FFI set). The inside of a translucent shape is full cover
exactly like the inside of an opaque one; the fast path now takes both, and a translucent interior
is written as three disjoint fills so no pixel is blended twice. The two opaque interior rects
overlap each other by a column and the corner boxes overlap them, which is harmless when the writer
replaces pixels and a double blend when it composites them.

Pixel-identical is the bar and it was checked, not assumed: the framebuffer checksum of all seven
deterministic screens of the app is unchanged (home 3734914924, send 1220561350, sending
1404447706, sent 2706036371, receiving 1774747256, received 113686983, exit 764111869). The
receive screen is an animated pulse and its checksum varies run to run on the unmodified engine
too, which is how it was ruled out as noise rather than taken for a regression. `tests/gfx`,
`alpha_dense`, `alpha_blend_unit`, `gfx_line_aa`, `gfx_coverage_ramp`, `blend_row_vs_ruu` and
`gfx_pixel_zero` are 15 pass, 0 fail with the change.

The lesson worth keeping: the fast path that existed was correct, and the gate that excluded
translucency was not a limitation of the shape but a limitation of the writer chosen for it.

## Honest limits of this page

- One host, one run of each configuration; C is gcc -O2, not zig cc.
- The llvm and wasm backends were unavailable here (no zig), so there are no
  native Ruu numbers yet; the sqlite kernel is baselined in Node only.
- Ratios on the small quick sizes are dominated by process startup and are
  not reported here.
