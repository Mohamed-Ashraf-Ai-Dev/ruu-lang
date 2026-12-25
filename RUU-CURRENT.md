# Ruu - current state of this tree

Version `1.1.0`. `ruu --version` prints the version and the build id; that command is the only
place a build id is stated. This page says what this tree is, how to run it, and what has
actually been verified. Where something is a record of another agent's run rather than a check
made here, it says so.

## What is in the tarball

- `compiler/` - lexer, parser, checker, ownership pass, IR, optimizer, backends
  (`interpreted`, `js`, `llvm`, `wasm`), packages, capabilities, audit, formatter, language
  server, site builder, and the APK/AAB toolchain under `compiler/backend/apk/`.
- `std/`, `crypto/` - the standard library signatures and the cryptography in JavaScript.
- `compiler/stdruu/` - 81 modules written in Ruu on top of builtins and externs (canvas, gl,
  gl2d, gl3d, glmath, ui, the kit* family, web, scene, collide, physics, particles, tween, iter,
  vecs, text, arabic, sound, webaudio, gamepad, reactive, channel, touch, android, sqlite, and
  the generated data tables among them). The directory is the list; a page that enumerates it
  from memory is wrong within a release, which is what happened to the enumeration this line
  replaces.
- `engine/` (`gpu`), `fb/` - the native GPU work and the host framebuffer shim
  (`fb/shim_env.c`) the gfx and surface tests build against.
- `examples/`, `conformance/`, `tests/` - 20 top-level example programs, 225 conformance
  programs, and 743 `*.test.js` files (729 at the top level, 12 of them under `tests/site/`),
  counted at commit `770d648a` with `ls conformance/programs/*.ruu | wc -l` and
  `find tests -name '*.test.js' | wc -l`. Those three numbers move with every landing, so they
  are stated at a commit rather than as figures that read as current for ever.

The vendored C/C++ sources **are** in this tree and in the package `npm pack` builds from it,
under `compiler/backend/vendor/`: `bearssl`, `freetype`, `harfbuzz`, `sheenbidi`, `sqlite`, `stb`
and `text`. What is not there are the built `lib*-host.a` and `lib*-android.a` archives; each
vendor directory's `build.sh` builds them with zig cc. Without the archives the tree still builds and runs everything that does not call
`text::`, `sql::`, `img::` or `net::https_*`; those natives fail at build time with a named error
that says to run `build.sh`.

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
`PATH`, or a `zig/` directory next to the checkout (or next to an install's `lib/`). Everything
else needs only node.

Gates:

```sh
npm test                    # tests/*.test.js; without zig the llvm and wasm lanes fail
                            # (RUU_ALLOW_NO_ZIG=1 turns them into skips)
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

## What this tree does on Android that it did not before

All of it is `import channel;` or `import androidapi;` in a program built with
`ruu build android`; `docs/ANDROID_PLATFORM.md` is the reference for each call and its level of
proof.

- **The wrapper's platform services** (`compiler/stdruu/channel.ruu`, 65 public functions over one
  `channel::call` path): alarms with cancel, list and a self-test of the fire path; a timed wake
  lock; vibration; a foreground service; toast; battery and network state; open link and open app;
  save and share; the system file picker; a live camera (`camera_open`, `camera_seq`, `camera_grab`,
  `camera_still`); five sensors (`accel`, `gyro`, `compass`, `light`, `proximity`); scheduled work
  on JobScheduler; back-press handling; deep links; and `finish()`. The manifest gets only the
  permissions the program's own sources name.
- **The reflection bridge** (`compiler/stdruu/androidapi.ruu`): any public Android class, method or
  field by name, batched up to 64 ops per exchange, in-process through JNI with the file channel as
  the fallback, a handle table capped at 128, callbacks through a 4096-event ring buffer, and
  permissions answered as events. `examples/notify_bridge` posts a notification through it with no
  Java in the wrapper that knows what a notification is.

Levels of proof, from `docs/ANDROID_PLATFORM.md`: device-confirmed on a realme RMX5070, Android 16
(API 36) - networking, the text-input widget, the three-button menu, SQLite, and the kit-demo and
GPU builds opening and drawing. Host-verified only: the reflection bridge (a desktop JVM and a
host build; no step of it has run on ART), the camera, the sensors, the picker, scheduled work and
the rest of the `channel` calls, whose device script has not run on an Android runtime yet. The
emulator (API 30) covers what the two demo APKs exercise.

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
  for the 231 programs in `conformance/MATRIX.md` comes from that file.
- All 231 programs in `conformance/MATRIX.md` (18 examples and the 213 conformance programs the
  tree held when it was generated) pass through the llvm/wasm code generator without a refusal.
  That is a lowering check only; it does not assemble or run anything. The tree holds 245 programs
  (20 examples and 225 conformance programs) at commit `770d648a`, so the 12 conformance programs
  added since that run are not in the matrix.

Recorded from a run with zig, not re-verified here (this environment has no zig):
`conformance/MATRIX.md` in this tree - 231 programs (18 examples and 213 conformance programs at
that run), 693 cells, 693 PASS, 0 NONDETERMINISTIC,
0 MISMATCH, 0 REFUSED, 0 SKIP. `tests/backend-llvm.test.js` 78/78 (wrong when it was written: the file holds 81
`test(` calls at 6edc0473 and held 80 at 88d0ff6c; it is now two files, 66 + 14, the same 80 rows),
`tests/backend-wasm.test.js` 51/51, whole suite 2488 tests with one machine-limit failure
(`stack_exhaustion` test 16). The leak measurements in docs/STABILITY.md are from
`tools/leak-check.mjs` with zig and python3 present, which this environment does not have. The
two shapes that used to leak (a `Vec` of `Vec`, a `Vec` passed to a closure) are fixed on a later
tree, measured by core; not re-measured here.

Device-verified, as recorded in `docs/ANDROID_PLATFORM.md` and not re-run here: networking
(http and https), the text-input widget, the three-button menu, SQLite, and the kit-demo and GPU
builds opening and drawing, all on a realme RMX5070, Android 16 (API 36), reported by the project
owner on 2026-12-03. The canvas/tap-drag demo was device-verified on an earlier build generation.

Not verified: this tree on a device; the AAB through bundletool; text rendering to a canvas on
device; the camera, the sensors, the picker, scheduled work and the reflection bridge on a
device; the Windows, Android and macOS artifacts of `--target`; any browser other than headless
Chrome; anything on a physical GPU.
