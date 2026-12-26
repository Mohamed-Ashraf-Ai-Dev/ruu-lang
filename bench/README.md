# Ruu performance suite

Benchmarks the Ruu interpreter and the js backend against a plain Node.js
baseline and a C baseline (gcc -O2) on four kernels, cross-checking that every
implementation prints the same RESULT checksum.

```
node bench/run.mjs                # full sizes, 5 reps each (a few minutes)
node bench/run.mjs --quick        # small sizes, for tests (~40 s)
node bench/run.mjs --only=fib     # one kernel
node bench/run.mjs --with-sqlite  # also run the sqlite kernel's baselines
node bench/run.mjs --no-interp    # skip the interpreter column
node bench/run.mjs --reps=9       # more repetitions (min is reported)
```

## Against C on one shape of work

`bench/vs_c.mjs` answers a narrower question than the suite above: how much
slower is Ruu than C at the same arithmetic in a tight loop. It times one shape
at a time (`arith_int`, `arith_float`), prints the iteration count, the compiler
and the flags beside the ratio, and is pinned by
`tests/bench_vs_c_ratio.test.js`.

```
node bench/vs_c.mjs --quick          # 20M iterations, 3 reps, ~5 s
node bench/vs_c.mjs                  # 200M iterations, 5 reps
node bench/vs_c.mjs --with-interp    # also time the interpreter (slow)
```

It needs zig for the llvm backend (`RUU_ZIG`, or zig on PATH). There are two C
baselines - `gcc -O2`, and `zig cc -O2`, which is the C toolchain the llvm
backend links with - because the ratio moves with the C compiler as much as with
anything else. Neither uses `-ffast-math`. Current numbers, the sensitivity
across C baselines and the 10.4x correction are in docs/PERFORMANCE.md.

## Layout

- `kernels/*.ruu` — the Ruu programs. Each accepts `quick` in os::args and
  prints `RESULT <checksum>`.
- `baselines/node/*.mjs` — the same work in plain Node.js.
- `baselines/c/*.c` — the same work in C, compiled with `gcc -O2` (zig cc is
  the reference C toolchain; gcc is used where zig is unavailable and the doc
  says so).
- `out/` — build products (gitignore this; it is regenerated).
- `results/` — one JSON per run plus `latest.json`.

## Kernels

| kernel | work |
| --- | --- |
| `fib` | recursive fib (call overhead, checked arithmetic) |
| `strings` | string building by repeated concatenation |
| `json_roundtrip` | build a ~1.2 MB JSON document, parse it, walk it, stringify it |
| `sort_int` | Park-Miller LCG fill, `collections::sort_int`, checksum |
| `sqlite_crud` | in-memory sqlite: transaction of prepared inserts + aggregate query. Native backends only: `sql::` answers `Err(sql::unsupported_backend)` on the interpreter and js backend, so it is opt-in until a native run is possible |

Numbers mean wall-clock milliseconds for the whole process, min over reps.
The interpreter's number includes the check+lower+optimize front end (measured
separately as `interpreter front-end overhead` in the table header) and always
runs the quick size. Ratios and current results are in docs/PERFORMANCE.md.
