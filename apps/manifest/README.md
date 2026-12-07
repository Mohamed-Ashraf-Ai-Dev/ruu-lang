# ruuman - file manifests and JSON

A real files-and-JSON tool written in Ruu. It walks a directory tree, fingerprints
every file with SHA-256, writes the result as JSON, and then answers the questions a
release or a backup needs: what changed, is this tree still the one I recorded, what
is at this path in this document.

```
ruuman scan <dir> [--out=FILE]            # fingerprint every file under <dir>
ruuman verify <manifest.json> [--root=D]  # re-hash and report drift; exit 1 on any
ruuman diff <a.json> <b.json> [--json]    # added / removed / changed; exit 1 on any
ruuman query <file.json> <path>           # "files.0.sha256", "entries.2.amount"
ruuman fmt <file.json> [--indent=N] [--sort-keys] [--minify] [--write]
ruuman stats <file.json>                  # kind, size, depth, lines
```

## Running it

```
node bin/ruu.js run  apps/manifest/main.ruu --cap=args -- scan apps --out=apps.json
node bin/ruu.js test apps/manifest/tests.ruu

node bin/ruu.js build apps/manifest/main.ruu --backend=llvm --out=/tmp/ruuman --cap=args
/tmp/ruuman/program scan . --out=repo.json
/tmp/ruuman/program verify repo.json
```

Measured on this repository with the native build: **22,453 files, 425 MiB hashed in
7.9 s** (~2,800 files/s), and a re-verify of the same tree in the same order. The
manifest of the tree is byte-identical between two scans, because entries are walked
in sorted order.

`fs::` is confined to the directory the program is started in; `scan` of an absolute
path elsewhere needs `--fs-open` (interpreted) or `--fs-root=<dir>` (built).

## What it is made of

| File | What it holds |
|---|---|
| `main.ruu` | the six commands, flags, exit codes |
| `lib/walk.ruu` | recursive walk, SHA-256 per file, sorted `FileInfo` list |
| `lib/tree.ruu` | manifest as JSON and back, dotted-path query, recursive key sort, depth, merge diff |
| `tests.ruu` | 6 tests: round trip, query, sort, diff, depth |

Exit codes: `0` success, `1` drift or a refused command, `2` unknown command. A
manifest records `root`, `count`, `dirs` and `total_bytes` next to the file list, and
`verify` re-checks against the recorded root unless `--root` overrides it.

## What this exercised in Ruu

Recursion over `fs::list_dir`; `fs::read_bytes`, `fs::is_dir`, `fs::is_file`,
`fs::join`, `fs::write_text`; `crypto::sha256` and `crypto::to_hex` over binary data;
`binary::len`; JSON build (`json::obj`, `json::arr`, `json::int`, `json::str`),
`json::parse`, `json::get`, `json::at`, `json::object_keys`, `json::stringify`,
`json::stringify_pretty`; `Result` with `?` and `match`; a merge-walk diff; string
comparison and numeric-text tests; `ruu test`; a native build.

## What Ruu was missing, and what was done about it

1. **`core::unwrap_or` with an aggregate fallback is refused by the native backend.**
   `core::unwrap_or(json::object_keys(v), Vec::new())` compiles on the interpreter
   and fails on llvm with

   ```
   error[E-BACKEND]: llvm cannot compile Call ...: 'core::unwrap_or' with an
   aggregate fallback is not in the llvm backend yet
   ```

   **Workaround:** a `match` that assigns to a `var` declared first. Two places in
   `lib/tree.ruu`. A `Vec` fallback is an ordinary thing to write, so this is a real
   gap for anything that wants to build natively.

2. **No `fs::mtime`, `fs::size` of a directory, or any timestamp per file.** A file
   manifest normally records modification times; Ruu's `fs` exposes `size` and
   nothing else about a file's metadata. This tool therefore records only path,
   bytes and SHA-256, and says so.

3. **No recursive walk in `fs`.** Expected for a small stdlib, but every file tool
   in Ruu will write the same 15-line recursion (`lib/walk.ruu`).

4. **`??` is for optionals only.** `json::as_int(v) ?? 0` is
   `error[E0201]: '??' needs an optional on the left, found Result<int64>`; the Result
   form is `core::unwrap_or`, which the native backend partly refuses (see 1). Two
   different unwrap idioms for two result kinds, and the one that works everywhere is
   the `match`.

5. **A built artifact cannot write outside its working directory** unless the root was
   baked in with `--fs-root` at build time. Correct as a security default, but a tool
   that takes an output path has to be told at build time, and the failure only shows
   up when the program runs (`fs::outside_root`, with a message that names the fix).

6. **Imports resolve from the entry file's directory**, so `ruu check lib/tree.ruu`
   fails even though the module is correct in its program. Same as in `apps/ledger`.

7. **No sort for a `Vec` of structs** (`collections::` has int, string and decimal
   only), so `sort_by_path` is hand-written insertion sort.

The tool is complete and runs; the list above is what it cost.
