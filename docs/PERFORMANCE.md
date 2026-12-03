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

Startup floor on this host: bare node 21.4 ms, a built ruu-js "hello" 89.5 ms,
a C binary ~1 ms.

| kernel | size | ruu-js | node | C (gcc -O2) | ruu-js / node | ruu-js / C |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| fib | n=32 recursive | 282 | 54.5 | 4.9 | 5.2x | 58x |
| strings | 200,000 appends | 221 | 70.2 | 11.9 | 3.2x | 19x |
| json_roundtrip | 20,000 objects (1.26 MB) | 746 | 71.1 | 29.5 | 10.5x | 25x |
| sort_int | 300,000 int64 | 363 | 212 | 38.5 | 1.7x | 9.4x |

Minus startup (ruu-js ~89 ms, node ~21 ms, C ~1 ms), the work-only ratios are:
fib 5.8x node / 49x C, strings 2.7x / 12x, json 13.2x / 23x, sort 1.4x / 7.3x.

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

## Honest limits of this page

- One host, one run of each configuration; C is gcc -O2, not zig cc.
- The llvm and wasm backends were unavailable here (no zig), so there are no
  native Ruu numbers yet; the sqlite kernel is baselined in Node only.
- Ratios on the small quick sizes are dominated by process startup and are
  not reported here.
