# warehouse - stock, sales and quotes

A multi-module Ruu project that uses generics, traits and a real package
dependency. It keeps an inventory of products and services, sells units, and
builds quotes with a volume discount and VAT per tax class.

```
warehouse product SKU-1 "Olive oil 1L" 120.00 --on-hand=40 --reorder=10
warehouse product SKU-3 "Book: compilers" 250.00 --on-hand=3 --tax=exempt
warehouse service CONSULT "Setup visit" 300.00 --hours=2
warehouse stock SKU-1 10
warehouse sell SKU-1 5
warehouse quote SKU-1:4 SKU-3:1 CONSULT:1
warehouse list | low | report
```

## Running it

```
# the package is vendored from packages/tables; run/build restores deps/ from ruu.lock
cd apps/warehouse && node ../../bin/ruu.js add packages/tables

node ../../bin/ruu.js run  main.ruu --cap=args -- report
node ../../bin/ruu.js test tests.ruu
node ../../bin/ruu.js build main.ruu --backend=llvm --out=/tmp/wh --cap=args
/tmp/wh/program quote SKU-1:4 SKU-3:1 CONSULT:1
```

The commands above were run from `apps/warehouse`; from the repository root the
same file is `apps/warehouse/main.ruu`.

## Layout

| Path | What it holds |
|---|---|
| `ruu.json`, `ruu.lock` | the package manifest and lock (dependency: `tables` by path) |
| `packages/tables/` | the `tables` package: money text and text-table layout |
| `lib/model.ruu` | `Keyed`, `Priced` (with a default method), `Product`, `Service`, generic `Table<T>` with `impl<T: Keyed>`, `total_net<T: Priced>` |
| `lib/pricing.ruu` | quote lines, volume discount tiers, VAT per class, explicit half-even rounding |
| `lib/store.ruu` | the inventory JSON file |
| `lib/report.ruu` | tables, stock value, low stock, top sellers |
| `main.ruu` | nine commands, flags, exit codes |
| `tests.ruu` | 9 tests over the generic table, the tiers, VAT, the round trip and the rendering |

## What this exercised in Ruu

A user-defined trait with a **default method** (`Priced::tax_rate`); two structs
implementing two traits each; a **generic struct with a bounded impl**
(`impl<T: Keyed> Table<T>`, so `find`, `upsert`, `remove` and `keys` work for
products and services alike); a **bounded generic function**
(`total_net<T: Priced>`); trait methods called through the bound
(`self.rows[i].key()`); `&dyn`-free static dispatch; the package manager
(`ruu add packages/tables`, `ruu.json`, `ruu.lock`, `deps/`); modules across five
files plus a package; decimals with explicit rounding; JSON persistence; native
build.

The whole thing builds natively, generic instantiation and all:

```
$ ruu build apps/warehouse/main.ruu --backend=llvm --out=/tmp/wh --cap=args
$ /tmp/wh/program report
stock value        5252.00
...
```

## What Ruu was missing, and what was done about it

1. **A module cannot be checked alone** (same as the other apps): imports resolve
   from the entry file's directory, so `ruu check lib/model.ruu` only works for
   files with no imports. Everything is checked through `main.ruu`.

2. **`ruu check`/`ruu test` on any file inside a package directory resolves
   dependencies and writes a `ruu.lock`.** Running `ruu check
   packages/tables/tables.ruu` created `packages/tables/ruu.lock` ("resolved 0
   package(s)"). Harmless but surprising: a check writes a file.

3. **`Result<()>` cannot lower on llvm or wasm** (the `store void void` bug), so
   `store::save` returns `Result<bool>`.

4. **`impl<T: Keyed>` works, but a generic method that returns a `?T` payload does
   not exist here**: `Table::get` would have to copy `T`, which is not `Copy`, so
   callers use `find` and then index `rows`. A `&T`-returning accessor would need
   lifetimes the language does not spell; the workaround is `find` + index.

5. **No sort for `Vec<string>` beyond `collections::sort_string`** (fine here) and
   none for a `Vec` of structs, so the top-sellers ranking is a hand-written
   selection sort over parallel `Vec`s.

6. **Interpolation holes take names, not calls** (`{tables::money(x)}`), so every
   formatted value is bound to a local first. Visible in every print site here.

7. Package versions are exact and there is no `ruu update`; a path dependency is
   recorded as an absolute `resolved` path in `ruu.lock`, which is machine-specific
   and shows up in diffs when the checkout moves.
