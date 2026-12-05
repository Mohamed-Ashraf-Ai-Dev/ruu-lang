# Ruu - current state of this tree

Version `0.7.0`, build id `0.7.0-602b863` (`ruu --version` prints both). This page says what
this tree is, how to run it, and what has actually been verified. Where something is a record
of another agent's run rather than a check made here, it says so.

## What is in the tarball

- `compiler/` - lexer, parser, checker, ownership pass, IR, optimizer, backends
  (`interpreted`, `js`, `llvm`, `wasm`), packages, capabilities, audit, formatter, language
  server, site builder, and the APK/AAB toolchain under `compiler/backend/apk/`.
- `std/`, `crypto/` - the standard library signatures and the cryptography in JavaScript.
- `compiler/stdruu/` - modules written in Ruu on top of builtins and externs: `canvas`, `gl`,
  `gl2d`, `gl3d`, `glmath`, `ui`, `kit*`, `web`, `scene`, `collide`, `physics2d`, `particles`,
  `tween`, `iter`, `vecs`, `text`, `arabic`, `sound`, `webaudio`, `gamepad`, `reactive`,
  `channel`, `touch`, `android`, `sqlite`.
- `engine/` (`gpu`, `text`), `fb/` - the native framebuffer/text/GPU work and its state notes.
- `examples/`, `conformance/`, `tests/` - 18 top-level example programs, 213 conformance
  programs, 317 test files.

The vendored C/C++ sources are **not** in this tarball. They ship as three separate
archives and are unpacked into `compiler/backend/vendor/`: harfbuzz, sqlite, and
bearssl/freetype/sheenbidi/stb/text. Each vendor directory has a `build.sh` that rebuilds its
`lib*-host.a` and `lib*-android.a` with zig cc. Without them the tree still builds and runs
everything that does not call `text::`, `sql::`, `img::` or `net::https_*`; those natives fail
at build time with a named error that says to run `build.sh`.

## Run the language

Node.js 20 or newer. `bin/ruu.js` is the whole CLI.

```sh
node bin/ruu.js check examples/fib.ruu     # type check and ownership check
node bin/ruu.js run examples/fib.ruu       # check, lower to IR, optimize, interpret
node bin/ruu.js test examples/shapes.ruu   # every fn test_*()
node bin/ruu.js build examples/fib.ruu --out=build          # js: program.mjs + ruu-runtime.mjs
node bin/ruu.js build examples/fib.ruu --backend=llvm --out=native   # needs zig
node bin/ruu.js build examples/fib.ruu --backend=wasm --out=wasm     # needs zig
node bin/ruu.js backends                   # what each backend produces and whether it can run here
```

`llvm` and `wasm` drive the clang inside a zig distribution, found through `$RUU_ZIG`, the
`PATH`, or `/tmp/tc/zig-x86_64-linux-0.17.1/zig`. Everything else needs only node.

Gates:

```sh
npm test                    # tests/*.test.js; native and wasm parts skip without zig
node conformance/run.js     # every program through every backend, rewrites conformance/MATRIX.md
```

## Build an APK and an AAB (Linux and Termux)

Needs node, zig, and the vendor archives unpacked. No Android SDK, no Java, no Gradle: APK/AAB
assembly, signing and the protobuf manifest encoder are in-house (`compiler/backend/apk/`).

```sh
export RUU_ZIG=/path/to/zig
node bin/ruu.js build android examples/android-project/main.ruu \
  --package=dev.ruu.sample --name=RuuSample --type=debug-apk --out=build

node bin/ruu.js keygen --alias=release --cn="My App"
node bin/ruu.js build android examples/android-project/main.ruu \
  --package=dev.ruu.sample --name=RuuSample --type=release-aab --out=build
```

`--type` accepts `debug-apk`, `release-apk` and `release-aab`. On Termux the same commands
work; zig must be an aarch64-linux build or run under a proot.

Status of the Android work, as recorded by the Android workstream on this tree's parent
snapshot and not re-run here (this environment has no zig and no vendor archives): the debug
APK and the release AAB were produced and structurally checked (APK: v2 signature, dex, arm64
`.so`; AAB: protobuf `AndroidManifest.xml`, `BundleConfig.pb`, `base/` layout, v1 JAR
signature). The AAB has not been through Google's bundletool or uploaded to Play - the
protobuf encoder is ours, so treat the AAB as build-verified only.

## Where the C-to-Ruu bindings live

- `extern "C" fn ...` in a `.ruu` file plus `--link=<lib.a>`: the plain way to call any C
  static library. Example: `tests/android_platform/platform.ruu`.
- Native builtin stdlib functions (fast path, no `.a` needed):
  - `compiler/semantic/stdlib.js` - the type signatures the checker sees;
  - `compiler/backend/runtime.js` - the interpreter's implementation of each builtin;
  - `compiler/backend/js.js` - routes namespaces to native calls where native-only;
  - `compiler/backend/llvm.js` - the builtin table for the llvm and wasm backends, the
    `RUU_RT_C` C glue emitted into every native build, and the archive-link logic.
- `compiler/stdruu/*.ruu` - modules written in Ruu on top of builtins and externs.
  `import touch;` finds them automatically.

### Adding a new C library

1. Vendor it under `compiler/backend/vendor/<name>/` with a `build.sh` that builds
   `lib<name>-host.a` and `lib<name>-android.a` through zig cc (`-fPIC`; freestanding targets
   need the header shims under `vendor/<name>/shim`).
2. Either call it with `extern "C"` plus `--link`, or promote hot paths to builtins: add the
   signature in `compiler/semantic/stdlib.js`, the interpreter implementation in
   `compiler/backend/runtime.js`, the llvm builtin entry and `RUU_RT_C` declaration in
   `compiler/backend/llvm.js`, and route the namespace in `compiler/backend/js.js`.
3. Add a differential test entry in `tests/std_differential.test.js` so the interpreter and
   llvm stay in lockstep.

## Verified, and how

Checked in this environment (no zig, no vendor archives, node 22.23.5):

- `ruu check`, `run`, `test`, `build` (js), `add`, `fmt`, `audit`, `clean`, `site build`,
  `keygen`, `backends`, `--version`, and the capability flags: run by hand against the programs printed
  in `README.md` and `docs/QUICKSTART.md`, output compared to the text on those pages.
- `tests/reference.test.js` (144 subtests), `tests/tutorial.test.js` (23) and
  `tests/docs_examples.test.js` (92): green. They compile every `ruu` program printed in
  `README.md` and `docs/` and compare printed output where the page shows it.
- Every example (18) gives the same stdout, exit status and trap position on the interpreter
  and the js backend, `examples/hash_tool.ruu` included (its HMAC key is a published test key,
  so it is deterministic). That comparison was re-run here, 18 of 18 identical. The js column
  for all 231 programs comes from `conformance/MATRIX.md` in this tree.
- All 231 programs (18 examples and 213 conformance programs) pass through the llvm/wasm code
  generator without a refusal. That is a lowering check only; it does not assemble or run
  anything.

Recorded from a run with zig, not re-verified here (this environment has no zig):
`conformance/MATRIX.md` in this tree - 231 programs, 693 cells, 693 PASS, 0 NONDETERMINISTIC,
0 MISMATCH, 0 REFUSED, 0 SKIP. `tests/backend-llvm.test.js` 78/78,
`tests/backend-wasm.test.js` 51/51, whole suite 2488 tests with one machine-limit failure
(`stack_exhaustion` test 16). The leak measurements in docs/STABILITY.md are from
`tools/leak-check.mjs` with zig and python3 present, which this environment does not have. The
two shapes that used to leak (a `Vec` of `Vec`, a `Vec` passed to a closure) are fixed on a later
tree, measured by core; not re-measured here.

Device-verified: the canvas/tap-drag demo on a real phone, from an earlier build generation.
Nothing in this tree has been run on a phone.

Not verified: the current tree on a device; the AAB through bundletool; SQLite on a device;
text rendering to a canvas on device; the Windows, Android and macOS artifacts of `--target`;
any browser other than headless Chrome; anything on a physical GPU.
