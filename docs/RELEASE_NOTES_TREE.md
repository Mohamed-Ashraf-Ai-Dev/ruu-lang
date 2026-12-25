# Release tree notes

How this tree was built and how to re-run every gate on it. The numbers from the run that
produced this tree are in the hand-off message, not here, because they move with every trunk.

## Filesystem behavior change

Built JS, LLVM and WASM programs now use their runtime current working directory as the
`fs::` sandbox root. Moving a build no longer carries the build machine's source path.
Use `ruu build --fs-root=PATH` to pin a root, or `RUU_FS_ROOT` at runtime to override it.
`--fs-open` disables confinement. `ruu run` and `ruu test` keep the entry-directory default.

## What this trunk adds

On top of the previous trunk: `crypto::hmac_sha256` (RFC 2104 over the existing one-shot
SHA-256) lowered on `llvm` and, through the shared lowering, on `wasm`; and a fix so a
refusal that comes from the shared lowering on `wasm` names `wasm`, not `llvm`.
`crypto::sha512` was already lowered on both native backends in the previous trunk.

Files touched by the delta, merged by hand: `compiler/backend/llvm.js`,
`compiler/backend/wasm.js`, `tests/backend-llvm.test.js`, `tests/backend-wasm.test.js`,
`tests/std_differential.test.js`. Plus `docs/BACKENDS.md`, which listed the native crypto
surface and still called `hmac` refused.

## Merge recipe

Deltas arrive as whole trees cut from some earlier trunk, not as patches, so a plain copy
loses work. For every file a delta changes:

1. Verify the announced `sha256sum` of the zip before unpacking it.
2. Find the delta's true base. Diff the unpacked tree against the previous trunk
   (`diff -rq`) and confirm the changed set matches what the delta claims. Deltas are often
   cumulative (this one carried `sha512` too), so the base is usually "previous trunk plus
   the earlier delta", not the previous trunk.
3. Rebuild that base per file by removing the delta's own new pieces from the delta's file
   (here: the `hmac` natives entry, the `ruu_std_crypto_hmac_sha256` function, the two
   `hmac` tests, and the `'crypto::hmac_sha256'` entry in `std_differential.test.js`) and
   check the result differs from the previous trunk only by the earlier delta's content.
4. Three-way merge with the current tree as ours:

   ```sh
   git merge-file -p ours.js base.js delta.js > merged.js   # then inspect the diff vs ours
   ```

5. Never take a delta's `conformance/MATRIX.md` or `conformance/results.json`; regenerate
   both from this tree's own runs (below).

## Gates

```sh
export PATH=/tmp/zig:$PATH          # zig 0.17.1, needed by the llvm and wasm backends

# fast suite (65 files, no native toolchain)
node --test $(cat /tmp/fast27.txt)        # the 65-file fast list

# backend suites; each file is heavy, split by --test-name-pattern when a single
# invocation runs past a 120s tool cap
node --test tests/backend-llvm.test.js tests/backend-llvm-stdlib.test.js
node --test tests/backend-wasm.test.js
node --test tests/std_llvm.test.js
node --test tests/std_differential.test.js
node --test tests/crypto.test.js tests/crypto_vectors.test.js tests/stdcrypto.test.js \
            tests/js_crypto.test.js tests/crypto_llvm_refusal.test.js

# conformance: 242 programs x 3 backends. Run in shards and merge the shard
# results.json files with the runner's own summary code so MATRIX.md and
# results.json stay authoritative.
node conformance/run.js $(cat /tmp/g38-00)      # writes conformance/results.json for the shard
cp conformance/results.json /tmp/rc0.json       # ... repeat for shards 1..6
node /tmp/mkmatrix.mjs                          # rebuilds MATRIX.md + results.json over all shards

# fuzz
node tools/fuzz/differential.mjs --count=200 --seed=1
```

Sandbox helpers the gates above use, kept outside the tree so they never ship:
`/tmp/fast27.txt` (fast file list), `/tmp/all131b.txt` (all 131 conformance programs),
`/tmp/g38-00` .. `/tmp/g38-06` (seven shards), `/tmp/mkmatrix.mjs` (shard merge),
`/tmp/sweep.mjs` and `/tmp/wsweep.mjs` (the two backend sweeps, run manually when the
suite would pass a 120s tool cap).

```text
```

`tests/backend-llvm.test.js`, `tests/backend-llvm-stdlib.test.js` and `tests/backend-wasm.test.js`
each contain a sweep that runs every conformance program the backend accepts; that is why they are
slow. The llvm sweep is the pair: the split cut the rows by subject, not the sweep.

## Packing

```sh
npm pack                                    # -> ruu-lang-<version>.tgz
find . -name '*.rej' -o -name '*.orig'      # must print nothing before packing
```

The published tarball must contain `compiler/`, `std/`, `crypto/`, `bin/`, `docs/`,
`examples/` and `package.json`, and must not contain `tests/`, `conformance/`, `.github/` or
`tools/fuzz`. Check with `tar tzf ruu-lang-<version>.tgz | grep -E '^(tests|conformance|\.github|tools/fuzz)/'`.

Clean-prefix install check:

```sh
d=$(mktemp -d) && cd "$d" && npm init -y >/dev/null && npm i /path/to/ruu-lang-<version>.tgz
npx ruu --version
npx ruu run /path/to/examples/fib.ruu
```

## Still refused on purpose

On `llvm` and `wasm`: the shapes listed under "What it refuses" in `docs/BACKENDS.md`
(a `Vec` or array of `int128`, trait objects by value, `Result` of a user enum, a Windows or
Android target for the fs, random and exit natives listed there). The conformance matrix
lists every refusal cell with its diagnostic; regenerate it, it is out of date.

## Numeric results that changed

`math::pow_float` is now computed by a fixed port of fdlibm's `e_pow.c` on every backend, instead of the engine's `Math.pow`. A program's result no longer depends on the node version. On about 4 in 100 random inputs the last digit differs from the old `Math.pow` result (within 2 ulp; the largest difference seen is 0.75 ulp from the exact value). Converting a decimal of scale 26 or more to a float (`core::to_float`, `as float64`) used `10 ** scale` in the interpreter, which is not correctly rounded on node 22, and now divides by the exactly rounded power of ten like the llvm and wasm backends do.

## Deliberate behavior change

A match arm pattern that binds a name already declared in the enclosing scope is now an error
(E0102, the language's no-shadowing rule). Before, `match e { A(r) => ... }` with an outer `r` was
accepted. The fixture in `tests/enum_reference_provenance.test.js` that relied on it now uses a
different arm binding name (`q`); it still checks that pattern bindings do not leak out of the match.

## Deliberate behavior change: relocatable filesystem (patch 19)

Built artifacts now use the runtime working directory as the filesystem root instead of a path
fixed at build time. A program built in one place and run in another sees the files under the
directory it is started in.

## Render ABI and graphics on wasm

`export fn` marks a function the wasm host can call, `wasm::` framebuffer natives draw into memory
the host reads, and `--target=html` can run a canvas host. A program with `export fn` links as a
wasm reactor (no `_start`). See `docs/WASM.md` for the ABI, the canvas page and the gfx examples.
