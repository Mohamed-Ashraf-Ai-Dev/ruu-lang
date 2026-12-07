# ruu-ledger - an expense ledger on the command line

A real CLI program written in Ruu: six subcommands, a JSON file on disk, exact
money, per-category reports with monthly budgets, and CSV export. It is the kind
of tool a person keeps in their PATH, not a language example.

```
ruu-ledger add 12.50 food --note="lunch with Mona" --date=2026-12-01
ruu-ledger add 3.20 coffee
ruu-ledger budget food 100
ruu-ledger list
ruu-ledger report --month=2026-12
ruu-ledger export --month=2026-12
ruu-ledger remove 2
```

## Running it

From a checkout of the repository (`node bin/ruu.js` is `ruu` here):

```
# interpreted: no toolchain beyond node
node bin/ruu.js run apps/ledger/main.ruu --cap=args -- add 12.50 food --note=lunch

# the tests
node bin/ruu.js test apps/ledger/tests.ruu

# a native binary (needs zig; see docs/BACKENDS.md), arguments granted at build time
node bin/ruu.js build apps/ledger/main.ruu --backend=llvm --out=/tmp/ledger --cap=args
/tmp/ledger/program add 12.50 food
/tmp/ledger/program report --month=2026-12
```

`--cap=args` is what lets the program read its own command line; it is granted to
the interpreted run on the command line and baked into a built artifact. The file
it reads and writes is relative to the working directory it is started in
(`--file=PATH` overrides the default `ledger.json`).

## What it is made of

| File | What it holds |
|---|---|
| `main.ruu` | argument parsing, the six commands, exit codes, help text |
| `lib/model.ruu` | `Entry`, `Budget`, `Ledger`; add, remove, budgets, date ordering |
| `lib/store.ruu` | the JSON file format, read and write, with a typed error for a broken file |
| `lib/report.ruu` | money formatting, totals, bars, budget lines, CSV |
| `tests.ruu` | 10 tests over the model, the report and the round trip |

Money is `decimal` everywhere and never a float: `19.99d + 0.01d` is exactly
`20.00`, and an amount with more than two decimal places is refused by name
(`ledger::amount`). The file stores amounts as JSON numbers with their exact text
(`json::decimal`), so `12.50` stays `12.50` on disk and on the way back.

Exit codes: `0` success, `1` a refused command or a bad file, `2` an unknown
command.

## What this exercised in Ruu

Modules and `pub` items across four files; structs with methods and `&mut self`;
`Result` with `?` and `match`; `decimal` arithmetic, `math::decimal_div`,
`math::round_dec`, `math::decimal_scale`; `Vec` insertion and removal; JSON build
and parse including exact decimals; `fs` read/write/exists; `time::parse_iso`,
`time::format_date`; `os::args`; `os::exit`; string slicing, padding and
comparison; `ruu test`.

## What Ruu was missing, and what was done about it

1. **`Result<()>` does not compile on the native or wasm backends.** A function
   whose return type is `Result<()>` makes the llvm lowering emit `store void void`
   and clang refuses the module:

   ```
   fn ok_only() -> Result<()> { return Result::Ok(()); }
   $ ruu build ok.ruu --backend=llvm
   program.ll:561:9: error: void type only allowed for function results
     store void void, ptr %t13
   ```

   The interpreter and the `js` backend accept it, so a program written against
   `ruu run` fails only when someone tries to build it. **Workaround used here:**
   `store::save` returns `Result<bool>` (always `true`) instead of `Result<()>`.
   This is the single most likely thing to bite a real program, because
   `Result<()>` is the natural return type of "write this file".

2. **No sort for a `Vec` of structs.** `collections::` has `sort_int`,
   `sort_string` and `sort_decimal` only. Sorting entries by date then id, and
   categories by total, is hand-written insertion sort twice (`model::sorted_entries`,
   `report::sort_totals`). A `sort_by(&Vec<T>, fn(&T, &T) -> bool)` is what a real
   program needs.

3. **A module cannot be checked or tested on its own.** Imports resolve from the
   *entry file's* directory, so `ruu check apps/ledger/lib/store.ruu` fails with
   E0401 (`cannot find module 'lib.model'`) even though the file is correct in the
   program it belongs to. Every check has to go through `main.ruu`.

4. **Borrowing a `Vec` element across a later mutation is refused (E0705).**
   Correct, but it means a sort cannot compare `&out[at]` and then `out.insert`:
   the neighbour's fields must be copied into locals first. Worth knowing before
   writing a container algorithm.

5. **String interpolation holes take a name, not a call.** `"{money(amount)}"` is
   `error[E0100]: unknown name 'money'`; the value has to be bound to a local
   first. Minor, but it shows up in every printing routine.

6. **`os::exit` takes `uint8`**, so a helper returning `int64` needs
   `os::exit(cmd(&rest) as uint8)` at every call site.

7. `print` is a builtin but `print_line` and `eprint_line` are `io::` functions;
   the bare names do not exist (`error[E0100]`).

None of these blocked the program: each has a workaround, and the program that
runs is in this directory. They are listed because a workaround is a language gap,
not a solution.
