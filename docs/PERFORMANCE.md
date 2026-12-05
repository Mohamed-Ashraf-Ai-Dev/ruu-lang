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

**Built-artifact startup** — a compiled ruu-js program spends ~68 ms over
bare node before `main` runs (89.5 ms vs 21.4 ms), loading and instantiating
the ~3,700-line `ruu-runtime.mjs`. This dominates short CLI runs.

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
   runtime emission). ~68 ms fixed startup per process; loading only the
   namespaces a program imports would cut most of it for CLI tools.
5. **`std/json.js` parse, two cheap wins**: a `String(f) === raw` fast path in
   `keepRaw` before the exact decimal comparison, and a `Set` instead of
   `keys.includes(k)` for duplicate-key detection (currently O(keys^2) per
   object — quadratic on wide objects, e.g. a 10k-key object is ~50M string
   comparisons).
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

### Measured: the worker thread costs ~30 ms of start-up and ~1.5x on allocation-heavy work

Every built js artifact runs its `main` in a `worker_threads` worker
(`runEntry`, `resourceLimits: { stackSizeMb: 256 }`), because the 600-locals x
6000-deep test needs a stack far past the main thread's ~1 MB.

- hello world: 65 ms wall, against 35 ms for the same artifact run on the main
  thread and 17 ms for `node -e`. The gap is one worker spawn plus a second
  parse of `ruu-runtime.mjs` (~14 ms each).
- the strings loop alone, same code, same process family: 74 ms in a worker
  vs 49 ms on the main thread. A compute-only loop (no allocation) measures
  the same in both (66 ms), so the penalty is garbage collection in a worker
  isolate, not the JIT.

Running on the main thread when the call graph is acyclic is **not sound**:
`conformance/programs/119_cons_list_linear.ruu` and `122_cons_list_shapes.ruu`
build 50,000-deep cons lists, and the runtime's recursive walks over a value
(`clone`, `show`, `deepEq`) exhaust a 1 MB stack even though the call graph has
no cycle. With that gate in place those two programs trap `[stack]` where the
interpreter prints results (2 MISMATCH of 104 cells); with the gate removed
they pass. A sound version needs iterative walks over deep values first, or a
re-exec with a larger `--stack-size` instead of a worker.

### Measured: the small-int call-site hook is neutral

Emitting Number arguments for callees that convert their parameters to Number
(and extending that conversion to directly recursive functions) changed fib(32)
from 188-190 ms to 185-190 ms: no gain. The floor for the same semantics in
plain JavaScript is 87-94 ms for BigInt returns and 102 ms with the checked
helpers, so the remaining fib time is BigInt boxing and per-call bookkeeping,
not argument conversion. A Number representation for `int64`/`uint64` values
(Number while the value is exactly representable, BigInt past 2^53) is the
lever that would move fib; it is a representation change, not a patch.

## Honest limits of this page

- One host, one run of each configuration; C is gcc -O2, not zig cc.
- The llvm and wasm backends were unavailable here (no zig), so there are no
  native Ruu numbers yet; the sqlite kernel is baselined in Node only.
- Ratios on the small quick sizes are dominated by process startup and are
  not reported here.
