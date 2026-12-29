# logstat

Reads an access log (one JSON object per line) and writes the report an operator actually reads:
per-route counts, 5xx counts, p50/p95/max/mean latency, and the lines that would not parse. Two
files come out, `report.json` and `report.txt`, and the text one is printed.

```sh
node bin/ruu.js build apps/logstat/logstat.ruu --backend=llvm --cap=args --fs-root=/var/log/app --out=build
build/program events.jsonl -o reports/
```

## Why this one is here

It is one program that does the same work on **all four backends**. It uses `json`, `string`,
`colls` and `fs` and nothing backend-specific, so the interpreter, the `js` backend, the native
`llvm` binary and the `wasm` module all build it. A program that has only ever run on one backend is
only known to work on that backend, and "Ruu runs my program" is a claim about one backend until
the same program has produced the same bytes on all four.

`sh apps/logstat/proof.sh` does that on one generated log and compares the output:

| step | what it shows |
|---|---|
| `ruu test` (5 tests) | nearest-rank percentiles, a broken line skipped rather than fatal, routes grouped and sorted, percent arithmetic that cannot divide by zero, a missing field named |
| 4 builds | js, llvm, wasm, and the interpreter, from one source file |
| 4 runs | each writes `report.txt` and `report.json` |
| `cmp` ×6 | both files are identical on all four backends, byte for byte |
| a node check | the report's `lines`, `parsed`, `skipped` and `errors_5xx` equal what node counts from the same log, and the per-route counts add up to the parsed lines |

Run on 2026-12-20 at main `0f8ad12b` (rebased), zig 0.17.1: PASS. `report.txt`
`a668f33e5c2032e2…`, `report.json` `6e214516d3123206…`, 603 lines, 600 parsed, 3 skipped, 33 5xx.

## Input

One JSON object per line:

```json
{"ts":"2026-12-20T09:00:01Z","route":"/api/orders","status":200,"ms":8}
```

`ts` is compared as text, so it sorts when it is ISO 8601; `status` and `ms` must be integers. A
line that is not that is reported with its line number and skipped. A missing or wrongly typed
field is one of `logstat::no_ts`, `no_route`, `no_status`, `no_ms`, `negative_ms`, or the JSON
module's own code.

## Limits, stated

- It reads the whole log into memory (`fs::read_text`). A log bigger than memory needs `stream`,
  which reads a chunk at a time; this program does not use it yet.
- No time bucketing, no grouping by status class, no percentile interpolation. Nearest rank only,
  and the report says `p50`/`p95` rather than pretending to a finer statistic.
- The mean is integer division, so it is the mean in whole milliseconds.
- Percentages are written by hand to one decimal place (`5.5`) so no float formatting decides the
  bytes of a report that is compared across four backends.
