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
