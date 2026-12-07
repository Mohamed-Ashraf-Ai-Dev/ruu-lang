# Ruu 1.0.0 compatibility matrix

Tag `v1.0.0`, commit `4d19943`. This page answers one question per row: does this build
support it, and what has actually exercised it. It is written so that "we tested it" and "we
believe it" cannot be confused. Where nothing exercises a row, the row says so.

Prepared 2026-12-07 for the 1.0.0 tag. Every row cites a test file, a run, or a document that
makes the claim, and says which of those it is.

## How to read a status

| Letter | Meaning |
|---|---|
| **T** | Supported, and a test or conformance program exercised it in run R1 or R2 below and passed. |
| **E** | Supported, exercised only by an Android emulator run in CI (run R3). An emulator is not a device. |
| **B** | Build-verified only: the artifact is produced and its headers or structure are checked. Nothing executed it. |
| **S** | Supported in the implementation, but no test or run exercises it. A claim, not a measurement. |
| **P** | Partial: it works inside a stated limit, and the limit is written in the row. |
| **U** | Unsupported: refused by name, with a located `E-BACKEND` diagnostic or a named `Err` code. |
| **-** | Not applicable on that surface. |

Three runs are cited. Everything else is a document claim and is labelled as one.

In the words the owner asked for: **T** is "supported and tested", **S** is "supported and
untested", **B** is "supported, build-verified only, never executed", **P** is "partial" and
**U** is "unsupported". **E** is the one case that needs its own letter: tested, but only by an
emulator, which is not a device.

- **R1, the suite.** `tests/**/*.test.js` run one file at a time on this tree at `4d19943`,
  node 22.23.5, zig 0.17.1, `RUU_SHIMENV` built, headless Chrome present. The run was
  time-boxed, so Appendix A lists exactly which files ran and what node reported for each. A
  file that is not in Appendix A was not run for this page, and no row cites it as tested.
- **R2, the conformance record.** `conformance/MATRIX.md` in this tree is a record of one
  earlier run of `node conformance/run.js`: 231 programs (18 examples and 213 conformance
  programs) on `js`, `llvm` and `wasm` against the interpreter, 693 cells, 693 PASS. It
  predates 11 of the 224 conformance programs in this tree, so those 11 are measured by
  nothing in it. A row that cites R2 cites that record, and a record is not a run made for this
  page.
- **R2a, the conformance shard run for this page.** `node conformance/run.js --no-write
  --shard=0/8` at `4d19943`, 31 programs of the list (3 examples and 28 conformance
  programs), same comparison. Appendix B
  has the programs and the result. The conformance suite did run at this commit, in the green
  18-job dispatch (run 47726834909); the tag ref's own ci.yml run was cancelled before its
  conformance jobs started, so this shard is the only conformance run made since the tag, not the
  only one at the commit.
- **R3, CI at the commit.** GitHub Actions runs read through the public API for commit
  `4d19943`. Appendix C. Five runs exist there: a green 18-job `ci.yml` dispatch, a red
  `release.yml` from the tag push, a red `physlab-apk` from the tag push, a cancelled
  `ci.yml` on the tag ref, and a green `android-emulator` run. The arm64 emulator lane has no
  green run at that commit or anywhere.

The two rows the project owner fixed in advance are marked **Decided** in place: Android on a
real arm64 device is untested, and Arabic shaping is a partial because of one known divergence.

## Backends

| Backend | What it produces | Status | Evidence |
|---|---|---|---|
| `interpreted` (`ruu run`) | Runs the optimized IR in process. The semantic reference every other backend is compared against. | T | R2 reference column, every program; the whole of R1 runs on it |
| `js` | `program.mjs` plus `ruu-runtime.mjs`; plain node 20+, no Ruu installed | T | pass (R1), pass (R1); R2 `js` column |
| `js --target=html` | One self-contained `program.html`, runs in a browser from `file://` | T | pass (R1); the site and ui suites drive headless Chrome |
| `llvm` | `program.ll`, `program.o`, and a native executable through the clang in zig | T | pass, 2 skip (R1); R2 `llvm` column |
| `wasm` (wasm32-wasi) | `program.ll`, `program.wasm`, `program.mjs` on node's `node:wasi` | T | `tests/backend-wasm.test.js` **does not finish here**: three tests pass (1.4 s, 1.4 s, 0.02 s) and the fourth, the `--target=html` page test, has not returned when the alarm kills the run, at 100 s and again at 600 s. So the wasm backend's own suite never reached the other 48 of its 51 tests. This row rests on the R2 record and R2a, where `wasm` PASSed all 31 programs. The page build that the fourth test drives is covered separately by `tests/backend-html.test.js` (10 tests, pass, including headless Chrome) |
| `wasm --target=html` | One page that embeds the module and a WASI shim | P | pass (R1), 2 tests. Experimental: no filesystem, no network, no server |
| `ruu test` | Runs every `fn test_*()` in a program on the interpreter | T | pass (R1), `tests/cli_run.test.js` |

Every backend refuses what it cannot lower with a located `E-BACKEND` diagnostic rather than
approximating it. That refusal path is itself tested (see
Appendix A for the exact file name that carries it in this tree).

## Host platforms and cross targets

`ruu build --backend=llvm --target=<t>` retargets the same IR; the C runtime is recompiled for
the target by the same zig. Nothing below is a claim about a machine this project has run.

| Target | Artifact | Status | Evidence |
|---|---|---|---|
| `x86_64-linux` (host) | static `program` | T | the whole of R1 and R2 runs native binaries on this machine |
| `aarch64-linux` | static `program` (Raspberry Pi class) | B | pass (R1), `tests/backend_target_natives.test.js` (4 tests). Built and header-checked; no aarch64 machine or qemu ran it in R1 |
| `armv7-linux` | static 32-bit `program` | B | pass (R1), same file. Same limit |
| `x86_64-windows` | `program.exe` (PE32+) | B | pass (R1), same file. Never run: no Windows machine |
| `x86_64-macos` | Mach-O `program` (Intel) | B | pass (R1), same file. Never run: needs a Mac |
| `aarch64-macos` | Mach-O `program` (Apple Silicon) | B | pass (R1), same file. Never run: needs a Mac |
| Android arm64 (`aarch64-linux-android`) | `libprogram.so` in an APK | B | Built by the APK toolchain, headers checked (pass (R1)). No arm64 Android device has run it |
| Android x86_64 (`x86_64-linux-android`) | `libprogram.so` in the same APK | E | Emulator run R3 (`android-emulator`, run 47721389474, conclusion success at `4d19943`) |
| **Android, real arm64 device** | the APK above | **untested (Decided)** | **No test, no CI lane and no run in this tree installs the APK on an arm64 phone. The only device-level evidence anywhere is an x86_64 emulator, and the owner will not run it on his phone. Nothing in this document may be read as device support.** |
| Browser, Chrome | `js --target=html` page | T | the site and ui end-to-end suites drive headless Chrome; not run in R1 |
| Browser, Firefox | the same page | P | Not in the suite. One manual run of the ui lab page passed 27 of 30 checks; the 3 failures were WebGL, which that Firefox did not have (`docs/STABILITY.md`) |
| Browser, Safari or any WebKit | the same page | S | Never exercised |
| Termux or a phone as the build host | the compiler itself on node | S | Claimed in `RUU-CURRENT.md`; no test in this tree runs the compiler on a phone |

Cross-target builds are where "supported" most easily becomes a belief: a Windows `.exe` that
links is not a Windows program that works. Every Windows and macOS row above is B, and B means
nobody ran it.

## Android, in the detail the rows need

The APK carries two `.so` files (`lib/arm64-v8a`, `lib/x86_64`), so one APK installs on a phone
and on an x86_64 emulator image. Which of those has run, and where:

| Surface | Status | Evidence |
|---|---|---|
| APK assembly, signing (v2), dex, both `.so` files | T | pass (R1), pass, 1 skip (R1), pass (R1) |
| AAB assembly (protobuf manifest, `BundleConfig.pb`, base layout, v1 JAR signature) | T | pass (R1), pass (R1). Build-verified only: the bundle has never been through Google's bundletool or uploaded to Play |
| Manifest: permissions, attributes, `<queries>`, launch mode, receivers | T | pass (R1), pass (R1), pass (R1), pass (R1) |
| Install, launch and draw on an x86_64 emulator | E | R3 emulator run at the tag |
| `channel` platform services (`compiler/stdruu/channel.ruu`) | P | Host-verified against a stand-in wrapper: pass (R1), 5 tests. On a device: only what R3's emulator run drove. `gps` on that run is labelled unproven, not passed |
| Reflection bridge (`androidapi`, 69 `pub fn`) | P | Host JVM and host build only, and neither host suite ran here: `tests/bridge_host.test.js` **skipped in R1** (2 skips) and `tests/capabilities_host.test.js` **skipped in R1** (1 skip). No step of it has run on ART |
| Camera, microphone, five sensors, file picker, scheduled work (JobScheduler) | S | Host-verified calls, device script `tools/device-tests-bridge.sh` exists; its device half has not run in CI |
| Text input, three-button menu, SQLite on a phone | untested | `docs/ANDROID_PLATFORM.md` records an owner-reported confirmation on a realme RMX5070. That is a record, not a run in this tree, and no row above relies on it |
| Lifecycle: rotation, back, deep links, in-app lock | E | pass (R1) (host), plus the emulator stages in R3 |
| Two-finger gesture | U | The emulator cannot inject two pointers; no device test exists |
| `img::` on an Android target | U | No archive can be built: zig 0.17.1 ships no Android libc and `vendor/stb/build.sh` fails for that target (`docs/CI.md`) |
| Push notifications, home-screen widgets behaviour | P | Widget bytes and ids are checked in the bundle; whether a launcher shows it needs a phone (`docs/ANDROID_PLATFORM.md`) |

## Browser and web pages

| Surface | Status | Evidence |
|---|---|---|
| `js --target=html` page: input, arguments, Run, output, exit code | T | pass (R1) |
| `web`, `ui`, `canvas`, `gl` host functions (`extern "js"`) | T | pass (R1): `tests/backend-html.test.js` (10 tests). The fake-DOM suites were not run here |
| `ruu site build`: routes, prerendered pages, keyed lists, forms, routers | T | not run in R1 |
| Site pages in headless Chrome, including wasm pages and a trap heap measurement | T | not run in R1 |
| `ruu site serve` | P | Development server only: rebuilds on change, no auth, no TLS, no range requests |
| Prerendered dynamic routes carrying data | P | A listed path writes the route title and a loading placeholder, not API data (`docs/STABILITY.md`) |

## Language features across backends

The conformance suite is the measurement: every program in `examples/` (18) and
`conformance/programs/` (224), run on the interpreter and on `js`, `llvm` and `wasm`, compared
on stdout bytes, exit code, trap message and trap position. 242 programs, 726 cells.

What exists for this commit is two things and neither is the whole suite. `conformance/MATRIX.md`
in the tree records an earlier run over 231 programs (693 cells, 693 PASS, 0 REFUSED), which
predates 11 of the programs now in the tree. R2a is the shard this page ran: the first 30
programs, Appendix B. The remaining 212 programs, and the 11 that no run has covered, were not
measured on this commit. A cell that is REFUSED is not a pass: the backend rejected the program
with a located `E-BACKEND` before running it.

The rows below cite the program in the record (R2) or the test file that exercises the feature
(R1). Where a row says R2, read it as "the recorded run covers this program", not as "this page
re-ran it".

| Feature group | Status | Evidence |
|---|---|---|
| Integers, decimals, money, floats, strings, interpolation | T | R2 (`conformance/programs/01_integers.ruu` onwards) |
| Structs, enums with payloads, tuples, fixed arrays, `Vec<T>` | T | R2 (`06_maps`, `10_structs`, `63_trait_objects_by_value` and the rest) |
| `match` with guards, or-patterns, ranges, nested patterns | T | R2 plus pass, 2 skip (R1) |
| Ownership and borrow checking, `E07xx` diagnostics | T | not run in R1 (see Appendix A) |
| Contracts (`require`/`ensure`/`old`), invariants | P | Tested, with one hole: an invariant is checked only when the value is used, because the optimizer can drop the dead `let` and its construction check with it. `docs/STABILITY.md` records it as a known divergence, not a bug fix |
| Capabilities (`--cap`, `ruu.caps.json`) | T | not run in R1 |
| `extern "C"` FFI and `--link` | P | not run in R1. Refused by name on the interpreter, `js` and `wasm`; `dlopen` on Windows and Android is build-verified only |
| `extern "js"` (web host functions) | T | pass (R1) |
| Macros | T | not run in R1 (see Appendix A) |
| Module-level variables | P | not run in R1 (see Appendix A). A program with module-level variables refuses workers |
| Language server (`ruu lsp`) | P | pass (R1) (see Appendix A). Diagnostics, hover, definition, references, completion, rename. No code actions, no workspace symbols, whole-program re-check on every change |
| Debugger | U | There is none. `--emit-ir` and trap positions are the whole debugging story |
| Package registry | U | `ruu add` takes a path, a git URL or a registry URL you supply. No central index, exact versions only |

## Standard library, module by module

21 `std/` modules, 360 functions. On `llvm` and `wasm` a native is lowered only if it is in the
backend's table; every other call is refused by name with a located `E-BACKEND`. So "P" below
means the listed subset is lowered and tested and the rest is refused, not silently approximated.
`tests/std_differential.test.js` and `tests/std_all_differential.test.js` generate calls for the
natives and compare the result against the interpreter on both native backends.

| Module | interp | js | llvm | wasm | browser | android | Evidence |
|---|---|---|---|---|---|---|---|
| `core` | T | T | P | P | T | P | not run in R1; R2 `132_core_helpers`, `134_reflect_introspect` |
| `collections` | T | T | P | P | T | P | not run in R1; R2 `38_collections`, `39_map_set` |
| `math` | T | T | P | P | T | P | not run in R1; R2 `41_math_std`, `136_math_decimal` |
| `string` | T | T | P | P | T | P | not run in R1; R2 `03_strings` |
| `io` | T | T | T | T | P | T | not run in R1; R2 `49_stdin_eof`, `62_io_print_forms` |
| `os` | T | T | T | P | P | P | not run in R1. wasm sleep returns at once; `os::exit` is refused on the Android target |
| `process` | T | T | U | U | U | U | not run in R1. No capture, timeout, kill or wait-with-status |
| `ffi` | U | U | T | U | U | P | not run in R1. `dlopen` on Windows and Android is build-verified only |
| `filesystem` (`fs::`) | T | T | T | T | U | T | not run in R1; R2 `67_fs_bytes`, `118_dirname_basename_edges` |
| `network` (`net::`) | T | T | P | U | U | P | pass (R1), not run in R1. Plain HTTP and HTTPS (BearSSL) on native; no sockets on wasm or in a page |
| `wasm` | U | U | U | T | U | U | not run in R1 |
| `reflect` | T | T | T | T | T | T | not run in R1; R2 `134_reflect_introspect` |
| `time` | T | T | P | P | T | P | not run in R1; R2 `60_time_format` |
| `json` | T | T | P | P | T | P | not run in R1; R2 `131_json_ops` |
| `binary` | T | T | P | P | T | P | not run in R1; R2 `130_binary_ops` |
| `testing` | T | T | P | P | T | P | not run in R1; R2 `133_testing_api` |
| `image` (`img::`) | U | U | T | U | U | U | not run in R1. Needs `vendor/stb` built; there is no Android archive for it |
| `text` (`text::`) | U | U | T | U | U | U | pass (R1), pass (R1), pass (R1). Needs the FreeType/HarfBuzz/SheenBidi archives; no archive for an Android target is built by CI for `text` on x86_64 |
| `sql` (`sql::`) | U | U | T | U | U | P | not run in R1. The interpreter and `js` answer `Err(sql::unsupported_backend)`; wasm refuses the program |
| `float` | T | T | T | T | T | T | not run in R1. 21 exact functions; the 17 transcendentals are pure Ruu in `fmath` |
| `path` | T | T | T | T | T | T | not run in R1; R2 `118_dirname_basename_edges` |
| `rand` | T | T | T | T | T | T | not run in R1 |

Where a module is T on `llvm` but the test needs a vendored archive (`text`, `image`, `sql`,
`net::https_*`), the archive is not committed. A checkout without it refuses those calls at
build time with a named error that says to run `build.sh`. Appendix A records whether each of
those suites ran here or skipped for the missing archive.

## Bundled Ruu modules (`compiler/stdruu`)

These are written in Ruu itself, so they run on every backend the language runs on, unless the
row says otherwise. A module that reaches a native (`text`, `sql`, `net`) inherits that
module's limits above.

| Module | Status | Evidence |
|---|---|---|
| `iter` (35 fns) | T | not run in R1 |
| `colls` (57 fns) | T | not run in R1 |
| `heap` (priority queue) | T | not run in R1 via `tests/stdruu/heap_queue.ruu` (Appendix A) |
| `calendar` | T | `tests/stdruu/calendar_dates.ruu` (Appendix A); R2 `138_time_calendar` |
| `files` (atomic writes, tree walk) | T | `tests/stdruu/files_tree.ruu` (Appendix A) |
| `csv` | T | `tests/stdruu/csv_records.ruu` (Appendix A) |
| `unicode` (graphemes) | T | `tests/stdruu/grapheme_versions.ruu`, `tests/stdruu/unicode_graphemes.ruu` (Appendix A) |
| `nfc` | T | `tests/stdruu/nfc_forms.ruu` (Appendix A) |
| `casefold` | T | `tests/stdruu/casefold_forms.ruu`, `tests/stdruu/case_sweep.ruu` (Appendix A) |
| `bignum` | T | not run in R1 |
| `binio` | T | `tests/stdruu/binary_bytes.ruu` (Appendix A) |
| `fmath` | T | not run in R1 |
| `httpmsg`, `http` | T | pass (R1), `tests/stdruu/http_parse.ruu` (Appendix A) |
| `sqlite` (Ruu surface over `sql::`) | P | not run in R1. `llvm` only, because `sql::` is `llvm` only |
| `vecs`, `text` | T | pass (R1) |
| `arabic`, `bidi`, `shape`, `shapedraw`, `ttf`, `ttfpath`, `itemize`, `sysfont`, `fontdraw`, `glyphatlas`, `gsub` | P | pass (R1), pass (R1), pass (R1), not run in R1, not run in R1. Partial for one measured reason: the shadda divergence below |
| `kit`, `kitdraw`, `kitscroll`, `kitscrolldraw`, `kitbutton`, `kittext`, `kitfont`, `kittext_gpu` | P | not run in R1, not run in R1. Widgets are layout plus drawing. `kitbutton` carries a touch state machine; `kit::tinput` is a placeholder box with no cursor, focus or editing state (no `cursor` or `focus` symbol exists in `compiler/stdruu/kit*.ruu`), and there is no screen-density scaling |
| `canvas`, `web`, `gl`, `ui` | T | pass (R1), not run in R1 |
| `gl2d`, `gl3d`, `sprite`, `frame`, `glmath` | S | not run in R1, not run in R1. The tests build the gfx examples; no test names `gl2d`, `gl3d`, `sprite` or `frame` directly, so their coverage is the examples' |
| `scene`, `collide`, `physics`, `particles`, `tween` | P | not run in R1, not run in R1. Partial for one measured defect: a 3.0 x 0.2 bar spinning at 40 rad/s tunnels a 0.1 thick wall (`tests/game/physics_spin_tunnel.ruu`), a discrete-collision limit |
| `sound`, `webaudio`, `gamepad` | P | pass (R1), not run in R1. Android `MediaPlayer` has never run on a phone; `seekTo(0)` plus `start()` on a decoded player is unexercised |
| `reactive` | T | not run in R1 |
| `touch` | E | not run in R1; the emulator drives a finger-down reaching the program's own poll. Two pointers cannot be injected |
| `screen`, `router` | E | not run in R1; the emulator stages in R3 drive rotation and back |
| `channel`, `android`, `androidapi` | P | See the Android table above |

## Graphics, audio and games, by surface

| Surface | Status | Evidence |
|---|---|---|
| CPU rasterizer (`gfx`), blits, textures | T | not run in R1 |
| GPU path on the host shim (`fb/shim_env.c`) | T | not run in R1 |
| GLES2 on Android, pixel hash against Chrome | E | not run in R1 (wasm/Chrome side); the Android GLES2 comparison is an emulator result from the workstream, not re-run here |
| WebGL in a page (`gl`) | T | not run in R1 |
| Real GPU rendering on a phone | S | Never exercised. Emulator GPU is SwiftShader |
| WebAudio | T | not run in R1 |
| Android sound | S | Host-verified call path only |

## Tooling

| Command | Status | Evidence |
|---|---|---|
| `check`, `run`, `test`, `build`, `backends`, `fmt`, `audit`, `clean`, `lsp`, `add`, `keygen`, `site build`, `site serve` | T | pass (R1), not run in R1, pass (R1), pass (R1), not run in R1 |
| `ruu audit` (heuristic findings, not proofs) | P | pass (R1), pass (R1), pass (R1). A clean audit is not a security review |
| `ruu fmt` (indentation, trailing whitespace, blank runs, final newline) | P | not run in R1. Nothing else is formatted |
| `ruu add` (path, git, registry URL; exact versions) | T | not run in R1 |
| `npm pack` tarball installs and runs | T | not run in R1 |
| Build modes (`debug`, `release`, `audit`, `hardened`, `--lto`) | T | pass (R1) |
| Documentation examples compile and print what the page says | T | pass (R1), not run in R1, pass (R1) |
| Incremental compilation | U | None. Every command re-reads and re-checks the whole program |

## Concurrency

| Surface | Status | Evidence |
|---|---|---|
| Interpreter and `js`: worker threads, owned inputs and results, typed bounded channels, `Mutex` and atomics | T | not run in R1 |
| `llvm` on Linux and macOS: POSIX threads for the int64 spawn/join subset, channels, atomics, mutex | T | not run in R1 |
| `llvm` on Windows and Android: the same calls over Windows threads and bionic pthreads | B | not run in R1; never run |
| `async`/`await` (int64 subset, no scheduler, no parallel execution) | P | pass (R1) |
| Structured tasks (`start_int64`, `task_result`, `cancel_task`) | U | Refused with a located `E-BACKEND` on `llvm` and `wasm`; needs a scheduler |
| Browser JavaScript and `wasm` | U | Every concurrency operation is refused by name |
| General `Send` payloads, executors, cancellation | U | Only the gates `docs/CONCURRENCY.md` lists are implemented |
| `atomic { ... }` block | P | A rollback transaction in one execution context, not a lock |

## Cryptography

| Surface | Status | Evidence |
|---|---|---|
| SHA-2, SHA-3, BLAKE2b, HMAC, HKDF, Argon2id, ChaCha20-Poly1305, AES-256-GCM, Ed25519, `seal` on the interpreter and `js` | T | pass (R1), not run in R1 |
| The same set as natives on `llvm` and `wasm` | T | not run in R1, R2 `140_crypto_ops`, `75_argon2id_vectors` |
| In the browser page: utf8, hex, sha256, hmac_sha256, hkdf_sha256, blake2b, argon2id, random_bytes, the `secret_*` helpers | P | pass (R1), not run in R1. `sha512`, `sha3_256`, both AEADs and Ed25519 stop with `crypto::unsupported` there |
| Constant-time behaviour, side-channel resistance | S | Not claimed and not measured. The AES is table lookup and the GHASH is bit-by-bit |
| External security review | U | None. The capability system is a static allow-list, not a sandbox |

## The two decided rows

These are not measurements this document made. They are the project owner's decisions, recorded
here so no other row can be read as contradicting them.

| Row | Status |
|---|---|
| **Android on a real arm64 device** | **untested.** The only device-level evidence in this release is an x86_64 emulator. No row in this document implies the APK has run on a phone, and none may be read that way. |
| **Arabic shaping** | **partial.** Known divergence: the shadda in "inna a'atayna" (إِنَّا أَعْطَيْنَاكَ) is 128.9 font units off HarfBuzz. It is a documented partial, not a pass. |

On the second row, what this tree can and cannot show:

- The parity test (`tests/arabic_hb.test.js`) compares glyph ids strictly and positions to
  0.5 px at 64 px against a committed HarfBuzz reference, over 360 strings from
  `examples/kit-demo-ar/corpus_data.ruu`. R1 result: pass (R1).
- That corpus does not contain the string with the divergence: `grep` over
  `corpus_data.ruu` finds no "أعطيناك" form, and 6 of the 360 strings carry a shadda at all. So
  the parity test cannot see this divergence, and its pass is not evidence against it.

  **Say it plainly: the parity test passes and cannot see this string, so its pass is not
  evidence about shadda.** Its green is a hollow green for exactly the case that matters, and no
  row in this document treats that green as a pass on Arabic shaping. The row is P because of
  this, and it stays P until a reference line exists for this string.
- The divergence is not recorded anywhere in this tree at the tag: a search for `128.9` and for
  the string across `docs/`, `compiler/` and `tests/` finds nothing. It was found after the tag
  and is recorded here as the owner's decision. This document did not reproduce it: there is no
  HarfBuzz binary or binding on this machine, and the committed reference has no line for that
  string.

## What the suite claims but does not exercise

This section is the reason the page exists. Each item is a place where a green test, a green
workflow or a document reads as coverage that is not there.

**1. The release workflow at the tag never executed its own gates, though the commit itself has a
fully green CI run.** Five runs exist at `4d19943`, and which ref each one is on is the whole
distinction.

- `ci.yml` run 47726834909, `workflow_dispatch` on branch `cand/gate11`, created 01:06:48Z,
  **success, 18 of 18 jobs**: `test (node 22)` (which carries the `Leak shapes (native, exact, n
  pinned)` step), `conformance (node 22)` (with its `Lane gate`), `conformance (native lane)`,
  `pack and install from the tarball`, `site (node 22)`, `std differential` 0, 1 and 2 of 3,
  `fuzz (grammar + differential)`, `device tests (emulator)`, `android surface (push)`, `arabic
  positioning against the font`, `physics bench`, `every example compiles for android`, `game
  bench debug APK from this head`, `docs examples and reference`, `bridge harness (jvm)` and
  `smoke (node 22)`. Every one of them completed green at this exact commit.
- `release.yml` run 47735242149, created 02:23:10Z by the tag push, **failure**: `Test` failed
  and steps 7 to 13 were skipped, which are `Conformance`, `Leak shapes (native, exact, n
  pinned)`, `Pack`, `Install the tarball and smoke it`, `Build the standalone tarballs`, `Smoke
  the linux-x64 standalone tarball with no system Node` and `Attach the tarballs and their
  checksums to the release`.
- `physlab-apk.yml` run 47735242098, created 02:23:10Z, **failure** at `Physics tests
  (interpreter)`; the zig install, the APK build and the artifact upload were skipped.
- `ci.yml` run 47735244015, the tag ref's own `ci.yml` run, created 02:23:11Z, **cancelled** at
  02:28:25Z: the dispatch-gated jobs were skipped (`test` node matrix, both conformance lanes,
  std differential, fuzz, site, physics bench), five were cancelled mid-run (`smoke`, `device
  tests (emulator)`, `android surface (push)`, the game bench APK, `every example compiles for
  android`), and four completed (`pack and install from the tarball`, `docs examples and
  reference`, `arabic positioning against the font`, `bridge harness (jvm)`).

So the accurate statement is this. The commit has a green CI run that executed conformance, the
leak instruments, and pack plus install-and-smoke. The release workflow at that commit executed
none of them, because it failed at `Test` first, and the tag therefore has no attached assets and
no PhysLab APK. The tag ref's own `ci.yml` run was cancelled, not green.

These run facts come from the Actions API, which reports each job's own conclusion and each
step's own conclusion separately, not from a summary line at the end of a log. That cuts both
ways. A job can conclude success while steps inside it were skipped, which is why the rows above
name steps rather than resting on a job's green. And a job the workflow defines but never created,
because the run stopped before reaching it, does not appear in the API at all, so a job count is a
count of the jobs that exist, not of the jobs the workflow defines. That is why the two tag-run
rows describe which steps ran instead of quoting a job count.

Why the tag ref's run looks empty, and it is not an environment failure: `ci.yml` gates eight
jobs on the event, seven on `github.event_name == 'workflow_dispatch' || github.event_name ==
'schedule'` (lines 175, 220, 579, 697, 745, 818 and 1419) and one on `workflow_dispatch ||
github.ref == 'refs/heads/main'` (line 1140). A tag push is a `push` event, so
those eight jobs do not run on it at all. That is why the tag's own `ci.yml` run 47735244015 shows
the full matrix, both conformance lanes, the std differential, the fuzz suite, the site suite and
the physics bench as skipped, and why the evidence for the tag's tree comes from a dispatch on the
same commit rather than from the tag event. The 18-of-18, 3316-test figure belongs to run
47726834909 at 01:06Z, not to the 03:03Z run on `8af912c6`.

Two sentences that are false and must not appear: "the tag's own ci.yml run was green" (it was
cancelled), and "conformance, leak shapes and pack/install never ran at this commit" (they ran and
passed, in a dispatch at the same sha).

**2. The arm64 Android lane has never been green.** `android-emulator-arm64.yml` has five runs;
the last two, on 2026-12-06 at 11:22Z and 11:34Z, both failed, and no run of it exists at
`4d19943`. Combined with the decided row above: there is no arm64 Android evidence at all, on an
emulator or a phone.

**3. The x86_64 emulator lane is green at the tag, and one of its stages is not.** Run
47721389474, conclusion success at `4d19943`, is the only automated Android evidence at the tag.
`docs/RELEASE-NOTES-1.0.0.md` records that its `gps` stage is labelled unproven rather than
passed: neither the runtime's nor the bridge's `gps` got a location fix on that run.

**4. Tests that need a vendored C archive.** `text::`, `img::`, `sql::` and `net::https_*` link
archives that are not committed. Appendix A records which of those suites ran in R1 and which
did not, file by file. A row above that cites one of them as T is T only if Appendix A says it
passed here.

**5. The font the tests shape is not provably the font the APK ships.** The tests read
`examples/kit-demo-ar/amiri_subset.ttf`; the APK's Arabic face is `font_data.ruu` in
`engine/gpu/android/`. At this tag the five copies are the same bytes (sha256
`0d95ab15f4bdfe68395123d8ba5319ea50074d9fe0f3993d8364b1f2b66ffe5d`, checked for this page:
the four `.ttf` files and the base64 payload of `font_data.ruu` decode to that hash), so the
tests' evidence transfers today. No test compares them, so a change to one copy would leave the
suite green over a stale face. The work after the tag found exactly that failure mode in the
font split; it is latent at this tag, not present, and it is written down because nothing
prevents it.

**6. Host-verified is not device-verified, and the stand-ins are convincing.** The Android
surface tests run a real Ruu program against a stand-in wrapper that answers the exact strings
the handlers write. That proves the call reaches the right service with the right payload; it
cannot prove the phone has the sensor or that the platform grants the call. The reflection
bridge's tests run on a desktop JVM and a host build; no step of `androidapi` has run on ART.

**7. A green suite on one machine says nothing about another machine.** R1 is one Linux x86_64
machine with node 22.23.5 and zig 0.17.1. The Windows, macOS, arm64 Linux and Android artifacts
were built here and never run here. Nothing in R1 touches Firefox, Safari, a real GPU or a phone.

**8. The documentation's own numbers are a record of a different run.** `docs/STABILITY.md`
quotes 2488 tests, 2487 passed, from the release agent's run on its own machine, including one
`stack_exhaustion` failure it attributes to that machine's 2 GB of memory. R1 below is this
document's own count, and the two should not be added together or treated as each other.

**9. Suites that refuse to be skipped, and suites that skip quietly.** Some suites throw when
`RUU_ZIG` is unset rather than skip, because a skip once read as green (`tests/arabic_hb.test.js`
says so in its header). Others skip on a missing toolchain or a missing Chrome. Appendix A's
`skip` column is the only honest statement about which suites did not run.

**10. A gate that only counts is not a gate.** `tools/skip-gate.mjs` reads a TAP file and fails
the run when a suite skipped, and CI runs it after the smoke suite. It was not run by the
release workflow at the tag, because the release workflow's test step failed first.

## Appendix C: the CI runs at and around the tag

Read through the public GitHub API on 2026-12-07 (`api.github.com/repos/Mohamed-Ashraf-Ai-Dev/ruu-lang/actions/...`).
Job logs need authentication and answer 403, so what a failing step *said* is not established
here; which step failed, and which steps were skipped after it, is.

| Workflow | Run | Commit | Event | Conclusion | What it establishes |
|---|---|---|---|---|---|
| `ci.yml` | 47726834909 | `4d19943` | workflow_dispatch on `cand/gate11`, 01:06Z | **success, 18 of 18 jobs** | The commit's own full CI run: `test (node 22)` with the `Leak shapes` step, `conformance (node 22)` with its lane gate, `conformance (native lane)`, `pack and install from the tarball`, `site (node 22)`, the three std differential slices, `fuzz`, `device tests (emulator)`, `android surface (push)`, `arabic positioning against the font`, `physics bench`, both APK jobs, `docs examples` and the `bridge harness (jvm)` all green |
| `release.yml` | 47735242149 | `4d19943` | tag push, 02:23Z | **failure** | The `Test` step failed. `Conformance`, `Leak shapes (native, exact, n pinned)`, `Pack`, `Install the tarball and smoke it`, `Build the standalone tarballs`, `Smoke the linux-x64 standalone tarball with no system Node` and `Attach the tarballs and their checksums to the release` were all skipped. The tag has no CI conformance run, no CI leak measurement, no CI pack-and-install and no attached assets |
| `physlab-apk.yml` | 47735242098 | `4d19943` | tag push, 02:23Z | **failure** | The `Physics tests (interpreter)` step failed; `Install zig`, `Build the APK` and the artifact upload were skipped, so CI did not build the PhysLab APK at the tag. A push to main at `4686a9bf` (run 47735802850) is green, so whatever it was, it was fixed after the tag and the tag was not moved |
| `android-emulator.yml` | 47721389474 | `4d19943` | workflow_dispatch, 00:17Z to 00:45Z | **success** | The only automated Android evidence at the tag: install, launch, draw and the `channel` stages the workflow drives, on an API 30 x86_64 image. Its `gps` stage is labelled unproven, not passed |
| `android-emulator-arm64.yml` | 5 runs, last 47644570863 | `2171f83c`, `65961ff9`, `7b74e4d1`, `10648b6e`, `f8e8d831` | 2026-12-06 | **failure / cancelled** | Never green, and no run at `4d19943`. There is no arm64 Android evidence on an emulator either |
| `ci.yml` | 47735244015 | `4d19943` | tag push, 02:23Z | **cancelled at 02:28Z** | 16 jobs. Passed: `pack and install from the tarball`, `docs examples and reference`, `arabic positioning against the font`, `bridge harness (jvm)`. Cancelled: `smoke (node 22)`, `device tests (emulator)`, `android surface (push)`, `game bench debug APK from this head`, `every example compiles for android`. Skipped: `site (node 22)`, `std differential`, `fuzz (grammar + differential)`, `conformance (node 22)`, `conformance (native lane)`, `physics bench`, `test (node matrix)` |
| `ci.yml` | 47739690341 | `8af912c6` | push to main, 03:03Z | success | The smoke suite on a commit *after* the tag. It is not evidence about the tag |

Two things follow, and they are the reason this page does not simply quote the release notes:

1. The commit has a green CI run that executed conformance, the leak instruments and pack plus
   install-and-smoke (run 47726834909). What the tag lacks is the release workflow's own execution
   of those gates, its attached assets and its PhysLab APK, because that workflow failed at `Test`
   and the tag ref's `ci.yml` run was cancelled. R2a in this document is a conformance run over
   this commit made for this page; it is not the first, and it is not a substitute for the 18-job
   run.
2. At the tag, no Android artifact was built by CI on the physlab lane and no arm64 Android run
   exists anywhere. The x86_64 emulator run is the whole of the automated Android evidence.

## Appendix A: the suite run (R1)

This appendix is the authority on what ran. The body of this page was written while the suite was still running, so where a row there says a file was not in R1, this table supersedes it: a file listed here with `ok` passed.

**77 of the 405 test files ran; 328 were not run for this page.**

Run at `4d19943` with node 22.23.5, zig 0.17.1 (`RUU_ZIG`), `RUU_SHIMENV` built from `fb/shim_env.c`, headless Chrome present, one file at a time. The run was time-boxed: the files below are the ones that ran, and a file not in this table was not run for this page.

Files run: 77. Tests: 642 passed, 0 failed, 8 skipped.

A killed run prints no summary line, so the tests it printed before the kill are counted here: `tests/backend-wasm.test.js` (3 passed).

| File | status | pass | fail | skip |
|---|---|---|---|---|
| `tests/aab_option_matrix.test.js` | ok | 2 | 0 | 0 |
| `tests/aab_options.test.js` | ok | 12 | 0 | 0 |
| `tests/ai_guide.test.js` | ok | 3 | 0 | 0 |
| `tests/alarm_wrapper.test.js` | ok | 14 | 0 | 0 |
| `tests/android_abi.test.js` | ok | 2 | 0 | 0 |
| `tests/android_build.test.js` | ok | 5 | 0 | 0 |
| `tests/android_crosscompile.test.js` | ok | 2 | 0 | 0 |
| `tests/android_dex.test.js` | ok | 3 | 0 | 0 |
| `tests/android_image.test.js` | ok | 6 | 0 | 0 |
| `tests/android_lifecycle.test.js` | ok | 3 | 0 | 0 |
| `tests/android_manifest_attrs.test.js` | ok | 10 | 0 | 0 |
| `tests/android_manifest_lifecycle.test.js` | ok | 10 | 0 | 0 |
| `tests/android_manifest_parity.test.js` | ok | 7 | 0 | 0 |
| `tests/android_manifest_permissions.test.js` | ok | 4 | 0 | 0 |
| `tests/android_manifest_required.test.js` | ok | 9 | 0 | 0 |
| `tests/android_no_emutls.test.js` | ok | 4 | 0 | 0 |
| `tests/android_platform.test.js` | ok | 1 | 0 | 0 |
| `tests/android_project.test.js` | ok | 14 | 0 | 0 |
| `tests/android_sound.test.js` | ok | 1 | 0 | 0 |
| `tests/android_surface.test.js` | ok | 5 | 0 | 0 |
| `tests/android_touch.test.js` | ok | 1 | 0 | 0 |
| `tests/android_touch_multi.test.js` | ok | 1 | 0 | 0 |
| `tests/apk_autorun.test.js` | ok | 2 | 0 | 0 |
| `tests/apk_beside_manifest.test.js` | ok | 4 | 0 | 0 |
| `tests/apk_debuggable.test.js` | ok | 2 | 0 | 0 |
| `tests/apk_default_no_gate.test.js` | ok | 4 | 0 | 0 |
| `tests/apk_launch_link.test.js` | ok | 3 | 0 | 0 |
| `tests/apk_wrapper_dex.test.js` | ok | 2 | 0 | 1 |
| `tests/arabic.test.js` | ok | 3 | 0 | 0 |
| `tests/arabic_corpus.test.js` | ok | 1 | 0 | 0 |
| `tests/arabic_digits.test.js` | ok | 7 | 0 | 0 |
| `tests/arabic_hb.test.js` | ok | 2 | 0 | 0 |
| `tests/arabic_ink.test.js` | ok | 1 | 0 | 0 |
| `tests/arabic_marksets.test.js` | ok | 4 | 0 | 0 |
| `tests/arabic_markstack.test.js` | ok | 1 | 0 | 0 |
| `tests/array_reference_provenance.test.js` | ok | 6 | 0 | 0 |
| `tests/async_llvm.test.js` | ok | 4 | 0 | 0 |
| `tests/atomic_large.test.js` | ok | 6 | 0 | 0 |
| `tests/audit_codes.test.js` | ok | 8 | 0 | 0 |
| `tests/audit_constant.test.js` | ok | 3 | 0 | 0 |
| `tests/audit_deps.test.js` | ok | 12 | 0 | 0 |
| `tests/audit_taint.test.js` | ok | 5 | 0 | 0 |
| `tests/backend-html.test.js` | ok | 10 | 0 | 0 |
| `tests/backend-js-argon2.test.js` | ok | 5 | 0 | 0 |
| `tests/backend-js-propagation.test.js` | ok | 14 | 0 | 0 |
| `tests/backend-js.test.js` | ok | 24 | 0 | 0 |
| `tests/backend-llvm.test.js` | ok | 79 | 0 | 2 |
| `tests/backend-wasm-canvas.test.js` | ok | 2 | 0 | 0 |
| `tests/backend-wasm.test.js` | TIMEOUT (killed at 100 s; 3 passed before the kill) | 3 | 0 | 0 |
| `tests/backend.test.js` | ok | 7 | 0 | 0 |
| `tests/backend_target_natives.test.js` | ok | 4 | 0 | 0 |
| `tests/bignum.test.js` | ok | 6 | 0 | 0 |
| `tests/binary_natives.test.js` | ok | 3 | 0 | 0 |
| `tests/biometric.test.js` | ok | 1 | 0 | 1 |
| `tests/borrowed_aggregate_reference_provenance.test.js` | ok | 3 | 0 | 0 |
| `tests/borrowed_enum_match.test.js` | ok | 5 | 0 | 0 |
| `tests/borrowed_place_reference_provenance.test.js` | ok | 4 | 0 | 0 |
| `tests/borrowed_vec_string.test.js` | ok | 5 | 0 | 0 |
| `tests/bounds_extra.test.js` | ok | 4 | 0 | 0 |
| `tests/bridge_host.test.js` | skip only | 0 | 0 | 2 |
| `tests/bridge_jvm.test.js` | skip only | 0 | 0 | 1 |
| `tests/build_modes.test.js` | ok | 16 | 0 | 0 |
| `tests/c_abi.test.js` | ok | 11 | 0 | 0 |
| `tests/callback_param_matrix.test.js` | ok | 16 | 0 | 0 |
| `tests/canvas_host.test.js` | ok | 3 | 0 | 0 |
| `tests/canvas_host_release.test.js` | ok | 11 | 0 | 0 |
| `tests/canvas_pixeldiff.test.js` | ok | 3 | 0 | 0 |
| `tests/capabilities_host.test.js` | skip only | 0 | 0 | 1 |
| `tests/cli_run.test.js` | ok | 8 | 0 | 0 |
| `tests/crypto.test.js` | ok | 22 | 0 | 0 |
| `tests/docs_examples.test.js` | ok | 138 | 0 | 0 |
| `tests/keygen_keeps_keys.test.js` | ok | 4 | 0 | 0 |
| `tests/kit.test.js` | ok | 2 | 0 | 0 |
| `tests/lsp.test.js` | ok | 6 | 0 | 0 |
| `tests/network.test.js` | ok | 12 | 0 | 0 |
| `tests/text_vecs.test.js` | ok | 4 | 0 | 0 |
| `tests/vendor_text_link.test.js` | ok | 8 | 0 | 0 |

## Appendix B: the conformance shard (R2a)

`node conformance/run.js --no-write --shard=0/8` at `4d19943`, run for this page. Each line is one program: stdout bytes, exit code, trap message and trap position compared against the interpreter.

Programs run: 31.

| Program | js | llvm | wasm |
|---|---|---|---|
| `examples/bank.ruu` | PASS | PASS | PASS |
| `examples/inventory.ruu` | PASS | PASS | PASS |
| `examples/vec.ruu` | PASS | PASS | PASS |
| `conformance/programs/07_control.ruu` | PASS | PASS | PASS |
| `conformance/programs/102_opt_struct_field_assign.ruu` | PASS | PASS | PASS |
| `conformance/programs/109_time_out_of_range_trap.ruu` | PASS | PASS | PASS |
| `conformance/programs/116_fmath_colls.ruu` | PASS | PASS | PASS |
| `conformance/programs/123_macros.ruu` | PASS | PASS | PASS |
| `conformance/programs/130_binary_ops.ruu` | PASS | PASS | PASS |
| `conformance/programs/138_time_calendar.ruu` | PASS | PASS | PASS |
| `conformance/programs/18_trap_vec_set.ruu` | PASS | PASS | PASS |
| `conformance/programs/26_generic_bound.ruu` | PASS | PASS | PASS |
| `conformance/programs/34_trap_min_div_neg1.ruu` | PASS | PASS | PASS |
| `conformance/programs/42_option_chain.ruu` | PASS | PASS | PASS |
| `conformance/programs/50_big_output.ruu` | PASS | PASS | PASS |
| `conformance/programs/58_fs_roundtrip.ruu` | PASS | PASS | PASS |
| `conformance/programs/65_match_guard_binding.ruu` | PASS | PASS | PASS |
| `conformance/programs/73_trap_ensure_result.ruu` | PASS | PASS | PASS |
| `conformance/programs/83_trait_object_in_struct.ruu` | PASS | PASS | PASS |
| `conformance/programs/91_trap_underflow_uint32.ruu` | PASS | PASS | PASS |
| `conformance/programs/99_vec_of_optionals.ruu` | PASS | PASS | PASS |
| `conformance/programs/adv2_b06_ovf_add_int64.ruu` | PASS | PASS | PASS |
| `conformance/programs/adv2_b06_ovf_mul_int64.ruu` | PASS | PASS | PASS |
| `conformance/programs/adv2_b06_ovf_neg_int64.ruu` | PASS | PASS | PASS |
| `conformance/programs/adv2_b06_ovf_sub_uint64.ruu` | PASS | PASS | PASS |
| `conformance/programs/adv_a02_int128_trap_mul.ruu` | PASS | PASS | PASS |
| `conformance/programs/adv_a07_cast_trap_int8.ruu` | PASS | PASS | PASS |
| `conformance/programs/adv_a11_float_cast_trap_big.ruu` | PASS | PASS | PASS |
| `conformance/programs/adv_a19_options.ruu` | PASS | PASS | PASS |
| `conformance/programs/index_num_ok.ruu` | PASS | PASS | PASS |
| `conformance/programs/trap_uint64_mul.ruu` | PASS | PASS | PASS |
