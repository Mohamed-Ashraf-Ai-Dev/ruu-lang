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

Every backend refuses what it cannot lower with an `E-BACKEND` diagnostic rather than
approximating it, and every refusal measured for this page names the line and column it
happened at, with one exception: the trait-object-over-an-enum refusal in *Constructs whose
validity depends on the backend* below names neither. That refusal path is itself tested (see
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
| Browser, Chrome | `js --target=html` page | T | the site and ui end-to-end suites drive headless Chrome; R1: `tests/site/selector_chrome.test.js` pass 1, `tests/backend-html.test.js` pass 10, `tests/web_ui.test.js` pass 3, `tests/canvas_pixeldiff.test.js` pass 3 |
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
| `ruu site build`: routes, prerendered pages, keyed lists, forms, routers | T | R1: 13 of 13 files pass (`tests/site/boot_wasm_wasi.test.js`, `tests/site/fake_dom_api.test.js`, `tests/site/fake_dom_canvas.test.js`, `tests/site/fake_dom_html.test.js`, and 9 more) |
| Site pages in headless Chrome, including wasm pages and a trap heap measurement | T | R1: `tests/site/selector_chrome.test.js` pass 1, `tests/site/boot_wasm_wasi.test.js` pass 1, `tests/gl_wasm.test.js` killed at 100 s, then rerun alone at 600 s: ok, 13 passed, 184 s, `tests/web_ui.test.js` pass 3 |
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
| Ownership and borrow checking, `E07xx` diagnostics | T | R1: 19 of 19 files pass (`tests/ownership.test.js`, `tests/ownership_early_return.test.js`, `tests/reference.test.js`, `tests/ref_escape.test.js`, and 15 more) |
| Contracts (`require`/`ensure`/`old`), invariants | P | Tested, with one hole: an invariant is checked only when the value is used, because the optimizer can drop the dead `let` and its construction check with it. `docs/STABILITY.md` records it as a known divergence, not a bug fix |
| Capabilities (`--cap`, `ruu.caps.json`) | T | R1: `tests/cap.test.js` pass 5, `tests/capabilities.test.js` pass 14, `tests/capabilities_host.test.js` skipped (1) |
| `extern "C"` FFI and `--link` | P | R1: 6 of 6 files pass (`tests/c_abi.test.js`, `tests/extern_callbacks_scalar.test.js`, `tests/extern_dup_sig.test.js`, `tests/extern_js.test.js`, and 2 more). Refused by name on the interpreter, `js` and `wasm`; `dlopen` on Windows and Android is build-verified only |
| `extern "js"` (web host functions) | T | pass (R1) |
| Macros | T | R1: `tests/macros.test.js` pass 8, `tests/macro_field_key.test.js` pass 4, `tests/macro_ident_member.test.js` pass 7 |
| Module-level variables | P | R1: `tests/module_vars.test.js` pass 38, `tests/ir_globalvar.test.js` pass 3. A program with module-level variables refuses workers |
| Language server (`ruu lsp`) | P | pass (R1) (see Appendix A). Diagnostics, hover, definition, references, completion, rename. No code actions, no workspace symbols, whole-program re-check on every change |
| Debugger | U | There is none. `--emit-ir` and trap positions are the whole debugging story |
| Package registry | U | `ruu add` takes a path, a git URL or a registry URL you supply. No central index, exact versions only |

### Constructs whose validity depends on the backend

Two constructs are accepted and run by the interpreter and `js`, and refused at build by `llvm`
and `wasm`. Both are ordinary shapes, so for a program that uses one, whether the program is
valid depends on the backend it is built for. Neither is in R1 or R2: no test file in this tree
carries either probe, and the conformance suite's trait-object programs use structs, not enums.

The cells below are a measurement made for this page on 2026-12-10, not a suite result. Each
probe was written to a file, run on the interpreter with `ruu run`, then built for `js`, `llvm`
and `wasm` and executed. `T` means that backend built the probe and printed what the row says;
`U` means it refused the probe with the text quoted under the table. The machine: Linux x86_64,
1 core (Intel Xeon Platinum 8375C, 2.9 GHz), node 22.23.5, zig 0.17.1, this tree at `4d19943`.
That is not the machine Appendix A names: these probes ran on 2026-12-10, after the suite sweep,
on a host with a different CPU, so the two sections state their own machine and neither number
crosses over.

| Construct | interp | js | llvm | wasm | Evidence |
|---|---|---|---|---|---|
| A `const` whose initializer is not a literal: another const's name (`const PROBE: float64 = PLAYER_HH;`), or arithmetic over a const (`const PROBE: float64 = PLAYER_HH + 0.15;`) | T | T | U | U | Probes 1 and 2 below. The interpreter and `js` print `1.77` and `1.62`; `llvm` and `wasm` refuse both, naming the const and its position. Measured on a `float64` const and on an `int64` const (`const DERIVED: int64 = BASE;`), same result both times. `docs/BACKENDS.md` lists the llvm limit as "const bindings of literal values". A const whose initializer is arithmetic over literals only (`const PROBE: float64 = 1.62 + 0.15;`, probe 3) builds and prints `1.77` on all four, so the line is the non-literal initializer, not arithmetic |
| A trait object over an enum: `&dyn Show` taken from an enum, and a by-value `dyn Show` | T | T | U | U | Probes 4 and 5 below. The interpreter and `js` print `circ 2.0`; `llvm` and `wasm` refuse both forms. The by-reference refusal names no line and no column; the by-value one is located at `17:30` |

The refusals, copied from the runs rather than paraphrased, because the exact words are what a
user searches for:

```text
compat_const_from_const.ruu:2:1: error[E-BACKEND]: llvm cannot compile Const at 2:1: const 'PROBE' is not a literal; only literal const values are in the llvm backend yet
compat_const_from_const.ruu:2:1: error[E-BACKEND]: wasm cannot compile Const at 2:1: const 'PROBE' is not a literal; only literal const values are in the wasm backend yet
compat_const_plain_ref.ruu:2:1: error[E-BACKEND]: llvm cannot compile Const at 2:1: const 'PROBE' is not a literal; only literal const values are in the llvm backend yet
compat_const_plain_ref.ruu:2:1: error[E-BACKEND]: wasm cannot compile Const at 2:1: const 'PROBE' is not a literal; only literal const values are in the wasm backend yet
compat_dyn_enum_ref.ruu:error[E-BACKEND]: llvm cannot compile this node: no struct named 'Sh0' is known to the llvm backend
compat_dyn_enum_ref.ruu:error[E-BACKEND]: wasm cannot compile null: no struct named 'Sh0' is known to the wasm backend
compat_dyn_enum_value.ruu:17:30: error[E-BACKEND]: llvm cannot compile Call at 17:30: a trait object from this value is not in the llvm backend yet
compat_dyn_enum_value.ruu:17:30: error[E-BACKEND]: wasm cannot compile Call at 17:30: a trait object from this value is not in the wasm backend yet
```

Three things about that text, all measured and none of them a guess at a cause. The two
`compat_dyn_enum_ref` refusals name no line and no column, which is the exception to the
located-refusal sentence above the Backends table. The two backends disagree with each other
about the object they are looking at: `llvm` calls `Sh0` a struct, `wasm` reports `null`, and
`Sh0` is an enum in both programs. The const refusals do name the const and its position, so a
user who hits one is told which const and where.

Where each limit lives in this tree, so a reader can follow it without a cause analysis here.
The const refusal is thrown at `compiler/backend/llvm.js:3768`, and `docs/BACKENDS.md` records the
llvm limit as "const bindings of literal values"; `docs/WASM.md` does not mention it. The
trait-object-over-an-enum refusal is thrown at `compiler/backend/llvm.js:3872` by reference and
at `:8424` and `:8449` by value, and no document in this tree records it, so this section is its
record. The wasm backend shares that one code generator (`compiler/backend/wasm.js`, lines 11-12)
and renames the refusal to the backend the user asked for (lines 351-353), which is why the wasm
text names wasm.

Neither construct is fixed in 1.0.0, and this page does not fix them: the rows are here so the
limit is visible before the program is written. The five probes, verbatim:

```ruu
const PLAYER_HH: float64 = 1.62;
const PROBE: float64 = PLAYER_HH + 0.15;

fn main() {
  print(to_string(PROBE));
}
```

```ruu
const PLAYER_HH: float64 = 1.62;
const PROBE: float64 = PLAYER_HH;

fn main() {
  print(to_string(PROBE));
}
```

```ruu
const PROBE: float64 = 1.62 + 0.15;

fn main() {
  print(to_string(PROBE));
}
```

```ruu
trait Show {
  fn show(&self) -> string;
}

enum Sh0 { Circ(float64), Dot }

impl Show for Sh0 {
  fn show(&self) -> string {
    match self {
      Sh0::Circ(r) => "circ " + to_string(r),
      Sh0::Dot => "dot",
    }
  }
}

fn by_ref(s: &dyn Show) -> string { return s.show(); }

fn main() {
  let a: Sh0 = Sh0::Circ(2.0);
  print(a.show());
  print(by_ref(&a));
}
```

```ruu
trait Show {
  fn show(&self) -> string;
}

enum Sh0 { Circ(float64), Dot }

impl Show for Sh0 {
  fn show(&self) -> string {
    match self {
      Sh0::Circ(r) => "circ " + to_string(r),
      Sh0::Dot => "dot",
    }
  }
}

fn main() {
  let a: dyn Show = Sh0::Circ(2.0);
  print(a.show());
}
```

## Standard library, module by module

21 `std/` modules, 360 functions. On `llvm` and `wasm` a native is lowered only if it is in the
backend's table; every other call is refused by name with a located `E-BACKEND`. So "P" below
means the listed subset is lowered and tested and the rest is refused, not silently approximated.
`tests/std_differential.test.js` and `tests/std_all_differential.test.js` generate calls for the
natives and compare the result against the interpreter on both native backends.

| Module | interp | js | llvm | wasm | browser | android | Evidence |
|---|---|---|---|---|---|---|---|
| `core` | T | T | P | P | T | P | 42 test files name it in the module-to-test map and 41 pass (not green: `tests/backend-wasm.test.js`); R2 `132_core_helpers`, `134_reflect_introspect` |
| `collections` | T | T | P | P | T | P | R1: `tests/collections_borrow.test.js` pass 6, `tests/collections_natives.test.js` pass 3; 18 other test files name it in the module-to-test map and 17 pass (not green: `tests/backend-wasm.test.js`); R2 `38_collections`, `39_map_set` |
| `math` | T | T | P | P | T | P | R1: `tests/fmath_math.test.js` pass 9, `tests/math_natives.test.js` pass 3; 13 other test files name it in the module-to-test map and 12 pass (not green: `tests/backend-wasm.test.js`); R2 `41_math_std`, `136_math_decimal` |
| `string` | T | T | P | P | T | P | R1: 8 of 8 files pass (`tests/borrowed_vec_string.test.js`, `tests/string_append.test.js`, `tests/string_append_native.test.js`, `tests/string_classes.test.js`, and 4 more); 31 other test files name it in the module-to-test map and 30 pass (not green: `tests/backend-wasm.test.js`); R2 `03_strings` |
| `io` | T | T | T | T | P | T | R1: `tests/stdlib_io_data.test.js` pass 10; 13 other test files name it in the module-to-test map and 12 pass (not green: `tests/backend-wasm.test.js`); R2 `49_stdin_eof`, `62_io_print_forms` |
| `os` | T | T | T | P | P | P | R1: `tests/os_args.test.js` pass 8, `tests/os_args_exit.test.js` pass 11; 13 other test files name it in the module-to-test map and 13 pass (`tests/std_llvm.test.js` was killed at 100 s and passed a rerun alone at 600 s, 236 s). wasm sleep returns at once; `os::exit` is refused on the Android target |
| `process` | T | T | U | U | U | U | R1: `tests/process_spawn.test.js` pass 11; 2 other test files name it in the module-to-test map and 2 pass. No capture, timeout, kill or wait-with-status |
| `ffi` | U | U | T | U | U | P | R1: `tests/ffi_dlopen.test.js` pass 7; 4 other test files name it in the module-to-test map and 4 pass. `dlopen` on Windows and Android is build-verified only |
| `filesystem` (`fs::`) | T | T | T | T | U | T | 29 test files name it in the module-to-test map and 28 pass (not green: `tests/backend-wasm.test.js`); R2 `67_fs_bytes`, `118_dirname_basename_edges` |
| `network` (`net::`) | T | T | P | U | U | P | R1: `tests/network.test.js` pass 12, `tests/network_limits.test.js` pass 3, `tests/no_network_imports.test.js` pass 4; 12 other test files name it in the module-to-test map and 12 pass. Plain HTTP and HTTPS (BearSSL) on native; no sockets on wasm or in a page |
| `wasm` | U | U | U | T | U | U | R1: 16 of 17 files pass; not green: `tests/backend-wasm.test.js` (killed at 100 s with 3 passed, and killed again at 600 s); `tests/gfx_wasm_apps.test.js` and `tests/gl_wasm.test.js` were killed at 100 s and passed reruns alone at 600 s (157 s and 184 s) (`tests/backend-wasm-canvas.test.js`, `tests/backend-wasm.test.js`, `tests/gfx_wasm_apps.test.js`, `tests/gl_wasm.test.js`, and 13 more); 4 other test files name it in the module-to-test map and 4 pass |
| `reflect` | T | T | T | T | T | T | R1: `tests/reflect.test.js` pass 8; 1 other test file names it in the module-to-test map and 1 pass; R2 `134_reflect_introspect` |
| `time` | T | T | P | P | T | P | R1: `tests/time_out_of_range_trap.test.js` pass 18, `tests/time_testing_natives.test.js` pass 4; 6 other test files name it in the module-to-test map and 6 pass; R2 `60_time_format` |
| `json` | T | T | P | P | T | P | R1: `tests/json-mirror.test.js` pass 2, `tests/json_decimal.test.js` pass 1, `tests/json_natives.test.js` pass 3; 6 other test files name it in the module-to-test map and 6 pass; R2 `131_json_ops` |
| `binary` | T | T | P | P | T | P | R1: `tests/binary_natives.test.js` pass 3, `tests/std_binary_u8.test.js` pass 3; 16 other test files name it in the module-to-test map and 16 pass; R2 `130_binary_ops` |
| `testing` | T | T | P | P | T | P | R1: `tests/testing_eq.test.js` pass 2, `tests/time_testing_natives.test.js` pass 4; 5 other test files name it in the module-to-test map and 5 pass; R2 `133_testing_api` |
| `image` (`img::`) | U | U | T | U | U | U | R1: `tests/android_image.test.js` pass 6; 5 other test files name it in the module-to-test map and 5 pass. Needs `vendor/stb` built; there is no Android archive for it |
| `text` (`text::`) | U | U | T | U | U | U | pass (R1), pass (R1), pass (R1). Needs the FreeType/HarfBuzz/SheenBidi archives; no archive for an Android target is built by CI for `text` on x86_64 |
| `sql` (`sql::`) | U | U | T | U | U | P | R1: `tests/sqlite.test.js` pass 6, 1 skip, `tests/sqlite_shim_abi.test.js` pass 1, `tests/sqlite_shim_stat.test.js` pass 5; 4 other test files name it in the module-to-test map and 4 pass. The interpreter and `js` answer `Err(sql::unsupported_backend)`; wasm refuses the program |
| `float` | T | T | T | T | T | T | R1: `tests/pow_float.test.js` pass 2; 3 other test files name it in the module-to-test map and 3 pass. 21 exact functions; the 17 transcendentals are pure Ruu in `fmath` |
| `path` | T | T | T | T | T | T | 2 test files name it in the module-to-test map and 2 pass; R2 `118_dirname_basename_edges` |
| `rand` | T | T | T | T | T | T | 3 test files name it in the module-to-test map and 3 pass |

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
| `iter` (35 fns) | T | R1: `tests/colls_iter_bounds.test.js` pass 20, `tests/colls_iter_more.test.js` pass 4, `tests/iter.test.js` pass 27, `tests/iter_adapters.test.js` pass 4 |
| `colls` (57 fns) | T | R1: `tests/colls_iter_bounds.test.js` pass 20, `tests/colls_iter_more.test.js` pass 4, `tests/colls_numeric.test.js` pass 4, `tests/fmath_colls.test.js` pass 4; 1 other test file names it in the module-to-test map and 1 pass |
| `heap` (priority queue) | T | R1: `tests/stdruu_ext.test.js` pass 76, 5 skip, `tests/stdlib_ruu.test.js` pass 9 |
| `calendar` | T | `tests/stdruu/calendar_dates.ruu` (Appendix A); R2 `138_time_calendar` |
| `files` (atomic writes, tree walk) | T | `tests/stdruu/files_tree.ruu` (Appendix A) |
| `csv` | T | `tests/stdruu/csv_records.ruu` (Appendix A) |
| `unicode` (graphemes) | T | `tests/stdruu/grapheme_versions.ruu`, `tests/stdruu/unicode_graphemes.ruu` (Appendix A) |
| `nfc` | T | `tests/stdruu/nfc_forms.ruu` (Appendix A) |
| `casefold` | T | `tests/stdruu/casefold_forms.ruu`, `tests/stdruu/case_sweep.ruu` (Appendix A) |
| `bignum` | T | R1: `tests/bignum.test.js` pass 6 |
| `binio` | T | `tests/stdruu/binary_bytes.ruu` (Appendix A) |
| `fmath` | T | R1: `tests/fmath_bounds.test.js` pass 8, `tests/fmath_colls.test.js` pass 4, `tests/fmath_math.test.js` pass 9; 1 other test file names it in the module-to-test map and 1 pass |
| `httpmsg`, `http` | T | pass (R1), `tests/stdruu/http_parse.ruu` (Appendix A) |
| `sqlite` (Ruu surface over `sql::`) | P | R1: `tests/sqlite.test.js` pass 6, 1 skip, `tests/sqlite_shim_abi.test.js` pass 1, `tests/sqlite_shim_stat.test.js` pass 5; 4 other test files name it in the module-to-test map and 4 pass. `llvm` only, because `sql::` is `llvm` only |
| `vecs`, `text` | T | pass (R1) |
| `arabic`, `bidi`, `shape`, `shapedraw`, `ttf`, `ttfpath`, `itemize`, `sysfont`, `fontdraw`, `glyphatlas`, `gsub` | P | R1: 17 of 17 files pass (`tests/arabic.test.js`, `tests/arabic_corpus.test.js`, `tests/arabic_digits.test.js`, `tests/arabic_hb.test.js`, and 13 more). Partial for one measured reason: the shadda divergence below |
| `kit`, `kitdraw`, `kitscroll`, `kitscrolldraw`, `kitbutton`, `kittext`, `kitfont`, `kittext_gpu` | P | R1: 7 of 7 files pass (`tests/kit.test.js`, `tests/kit_hit_space.test.js`, `tests/kit_layout_trap.test.js`, `tests/kit_nested.test.js`, and 3 more); 3 other test files name it in the module-to-test map and 3 pass. Widgets are layout plus drawing. `kitbutton` carries a touch state machine; `kit::tinput` is a placeholder box with no cursor, focus or editing state (no `cursor` or `focus` symbol exists in `compiler/stdruu/kit*.ruu`), and there is no screen-density scaling |
| `canvas`, `web`, `gl`, `ui` | T | R1: 12 of 12 files pass (`tests/gl_wasm.test.js` was killed at 100 s and passed a rerun alone at 600 s, 184 s) (`tests/backend-wasm-canvas.test.js`, `tests/canvas_host.test.js`, `tests/canvas_host_release.test.js`, `tests/canvas_pixeldiff.test.js`, and 8 more); 6 other test files name it in the module-to-test map and 6 pass |
| `gl2d`, `gl3d`, `sprite`, `frame`, `glmath` | S | R1: `tests/glmath_edge.test.js` pass 4. The tests build the gfx examples; no test names `gl2d`, `gl3d`, `sprite` or `frame` directly, so their coverage is the examples' |
| `scene`, `collide`, `physics`, `particles`, `tween` | P | R1: 6 of 6 files pass (`tests/game_collide.test.js` and `tests/game_physics.test.js` were killed at 100 s and passed reruns alone at 600 s, 190 s and 316 s) (`tests/game_collide.test.js`, `tests/game_particles.test.js`, `tests/game_physics.test.js`, `tests/game_scene.test.js`, and 2 more). Partial for one measured defect: a 3.0 x 0.2 bar spinning at 40 rad/s tunnels a 0.1 thick wall (`tests/game/physics_spin_tunnel.ruu`), a discrete-collision limit |
| `sound`, `webaudio`, `gamepad` | P | R1: `tests/android_sound.test.js` pass 1; 2 other test files name it in the module-to-test map and 2 pass. Android `MediaPlayer` has never run on a phone; `seekTo(0)` plus `start()` on a decoded player is unexercised |
| `reactive` | T | R1: `tests/reactive_web.test.js` pass 2, `tests/site/reactive.test.js` pass 2 |
| `touch` | E | R1: `tests/android_touch.test.js` pass 1, `tests/android_touch_multi.test.js` pass 1, `tests/touch_cursor.test.js` pass 2; 2 other test files name it in the module-to-test map and 2 pass; the emulator drives a finger-down reaching the program's own poll. Two pointers cannot be injected |
| `screen`, `router` | E | R1: `tests/router_stack.test.js` pass 1, `tests/screen_orientation.test.js` pass 1, `tests/screen_resize.test.js` pass 1; the emulator stages in R3 drive rotation and back |
| `channel`, `android`, `androidapi` | P | See the Android table above |

## Graphics, audio and games, by surface

| Surface | Status | Evidence |
|---|---|---|
| CPU rasterizer (`gfx`), blits, textures | T | R1: `tests/gfx.test.js` pass 3, `tests/gfx_blit_rect.test.js` pass 2, `tests/gfx-backends.test.js` pass 10, `tests/gfx_apps.test.js` pass 6, `tests/gfx_surface_gen.test.js` pass 1 |
| GPU path on the host shim (`fb/shim_env.c`) | T | R1: `tests/gpu_scene_labels.test.js` pass 1, `tests/gpu_textures.test.js` pass 1, `tests/gfx_shim_refusal.test.js` pass 3 |
| GLES2 on Android, pixel hash against Chrome | E | R1: `tests/gl.test.js` pass 6, `tests/gl_wasm.test.js` killed at 100 s, then rerun alone at 600 s: ok, 13 passed, 184 s (wasm/Chrome side); the Android GLES2 comparison is an emulator result from the workstream, not re-run here |
| WebGL in a page (`gl`) | T | R1: `tests/gl.test.js` pass 6, `tests/gl_wasm.test.js` killed at 100 s, then rerun alone at 600 s: ok, 13 passed, 184 s, `tests/gl_wasm_host_release.test.js` pass 8 |
| Real GPU rendering on a phone | S | Never exercised. Emulator GPU is SwiftShader |
| WebAudio | T | R1: `tests/web_host_audio_dispose.test.js` pass 5, `tests/game_webhost.test.js` pass 19 |
| Android sound | S | Host-verified call path only |

## Tooling

| Command | Status | Evidence |
|---|---|---|
| `check`, `run`, `test`, `build`, `backends`, `fmt`, `audit`, `clean`, `lsp`, `add`, `keygen`, `site build`, `site serve` | T | R1: 9 of 9 files pass (`tests/cli_run.test.js`, `tests/cli_flags.test.js`, `tests/cli_guard.test.js`, `tests/lsp.test.js`, and 5 more) |
| `ruu audit` (heuristic findings, not proofs) | P | pass (R1), pass (R1), pass (R1). A clean audit is not a security review |
| `ruu fmt` (indentation, trailing whitespace, blank runs, final newline) | P | R1: `tests/fmt_idempotent.test.js` pass 5, `tests/format_idempotence.test.js` pass 3, `tests/format_formatter.test.js` pass 17. Nothing else is formatted |
| `ruu add` (path, git, registry URL; exact versions) | T | R1: `tests/package.test.js` pass 15, `tests/package_cache.test.js` pass 9, `tests/package_compiler_parity.test.js` pass 4 |
| `npm pack` tarball installs and runs | T | R1: `tests/dist.test.js` pass 2, `tests/dist_imports.test.js` pass 2, `tests/workflow_builds.test.js` pass 6 |
| Build modes (`debug`, `release`, `audit`, `hardened`, `--lto`) | T | pass (R1) |
| Documentation examples compile and print what the page says | T | R1: `tests/docs_examples.test.js` pass 138, `tests/docs_transcripts.test.js` FAIL, 15 passed 2 failed, `tests/tutorial.test.js` pass 23 |
| Incremental compilation | U | None. Every command re-reads and re-checks the whole program |

## Concurrency

| Surface | Status | Evidence |
|---|---|---|
| Interpreter and `js`: worker threads, owned inputs and results, typed bounded channels, `Mutex` and atomics | T | R1: `tests/concurrency_threads.test.js` pass 102, `tests/concurrency_payloads.test.js` pass 32, `tests/concurrency_bool_trylock.test.js` pass 24, `tests/atomic_large.test.js` pass 6 |
| `llvm` on Linux and macOS: POSIX threads for the int64 spawn/join subset, channels, atomics, mutex | T | R1: `tests/native_threads.test.js` pass 14, `tests/native_channels.test.js` pass 18, `tests/concurrency_payloads_native.test.js` pass 8, `tests/concurrency_bool_native.test.js` pass 7 |
| `llvm` on Windows and Android: the same calls over Windows threads and bionic pthreads | B | no test file maps to this row (never run anywhere); never run |
| `async`/`await` (int64 subset, no scheduler, no parallel execution) | P | pass (R1) |
| Structured tasks (`start_int64`, `task_result`, `cancel_task`) | U | Refused with a located `E-BACKEND` on `llvm` and `wasm`; needs a scheduler |
| Browser JavaScript and `wasm` | U | Every concurrency operation is refused by name |
| General `Send` payloads, executors, cancellation | U | Only the gates `docs/CONCURRENCY.md` lists are implemented |
| `atomic { ... }` block | P | A rollback transaction in one execution context, not a lock |

## Cryptography

| Surface | Status | Evidence |
|---|---|---|
| SHA-2, SHA-3, BLAKE2b, HMAC, HKDF, Argon2id, ChaCha20-Poly1305, AES-256-GCM, Ed25519, `seal` on the interpreter and `js` | T | R1: 6 of 6 files pass (`tests/crypto.test.js`, `tests/crypto_vectors.test.js`, `tests/js_crypto.test.js`, `tests/js_crypto_trap.test.js`, and 2 more) |
| The same set as natives on `llvm` and `wasm` | T | R1: `tests/crypto_llvm_refusal.test.js` pass 2, `tests/sha256_native_vectors.test.js` pass 5, `tests/backend-llvm.test.js` pass 79, 2 skip, `tests/backend-wasm.test.js` killed at 100 s (3 passed before the kill), R2 `140_crypto_ops`, `75_argon2id_vectors` |
| In the browser page: utf8, hex, sha256, hmac_sha256, hkdf_sha256, blake2b, argon2id, random_bytes, the `secret_*` helpers | P | R1: `tests/backend-html.test.js` pass 10, `tests/js_crypto.test.js` pass 5. `sha512`, `sha3_256`, both AEADs and Ed25519 stop with `crypto::unsupported` there |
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
same commit rather than from the tag event. The 18-of-18 figure, with a test count of 3316 as reported for that run and not re-derived here, belongs to run
47726834909 at 01:06Z, not to the 03:03Z run on `8af912c6`. The 389-file, 3317-test figure quoted in Appendix A is a different run's measurement, so the two counts are not the same number stated twice.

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

This appendix is the authority on what ran. The body rows cite the files listed here.

**405 of the 405 test files ran; 0 were not run for this page.**

**Every number in this appendix came from one machine: a Linux x86_64 virtual machine (kernel 7.3.4 as `uname` reports it, one Intel Xeon Platinum 8259CL core at 2.5 GHz, 2 GB of memory), run by hand for this page. It is not a CI figure and it is not a claim about the language on any other machine. A different machine can pass or fail different files, and the 100 s bound below is this machine's, which has one slow core.**

How this sweep was made:

- **Selection:** every `tests/**/*.test.js` file in the tree at `4d19943`, 405 files, each run on its own as `node --test` on one machine (node 22.23.5, zig 0.17.1 via `RUU_ZIG`, `RUU_SHIMENV` built from `fb/shim_env.c`, headless Chrome present).
- **Bound:** 100 seconds per file. A file that exceeds it is killed, and the tests it printed before the kill are counted. 6 files were killed at 100 s. `tests/backend-wasm.test.js` was rerun at 600 s and was killed again; the other 5 were rerun alone at 600 s, outside the sweep, and all finished. Their rerun results are in the table and are not in the totals.
- **Machine-dependent note 1:** `tests/docs_transcripts.test.js` is red here only because the checkout sits beside a zig at `/tmp/zig/zig`; from a checkout with no zig beside it, it passes 17 of 17.
- **Machine-dependent note 2:** the 100 s bound is this machine's, and the sweep ran while other work shared the machine. A file that needed more than 100 s here is not shown to be slow elsewhere.
- **Not the same measurement as the CI figure.** The green 18-job `ci.yml` dispatch (run 47726834909) reports 389 files, 3317 tests, 3290 passed, 1 failed and 26 skipped. This sweep reports 405 files and the totals below. The two differ in selection, method and machine, and each is correct for what it measured. Do not subtract one from the other.

Files run: 405. Tests: 3060 passed, 2 failed, 26 skipped.

A killed run prints no summary line, so the tests it printed before the kill are counted here: `tests/backend-wasm.test.js` (3 passed), `tests/game_collide.test.js` (0 passed), `tests/game_physics.test.js` (0 passed), `tests/gfx_wasm_apps.test.js` (0 passed), `tests/gl_wasm.test.js` (0 passed), `tests/std_llvm.test.js` (0 passed).

One row here is red for a reason outside the tree. `tests/docs_transcripts.test.js` runs two `docs/REFERENCE.md` blocks that state what a machine without a native toolchain prints, and it scrubs zig from `PATH` and `RUU_ZIG` before running them. The tool also probes for a zig beside the checkout, so from a checkout under `/tmp` with zig at `/tmp/zig/zig` those two blocks read `ready` where the page says `unavailable`. The same file run from `/home/sandbox/work/ruu`, where no zig sits beside it, passes 17 of 17. That is the outcome the test comment predicts, not a red test in the tree.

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
| `tests/cap.test.js` | ok | 5 | 0 | 0 |
| `tests/capabilities.test.js` | ok | 14 | 0 | 0 |
| `tests/capabilities_host.test.js` | skip only | 0 | 0 | 1 |
| `tests/cast_reference_provenance.test.js` | ok | 3 | 0 | 0 |
| `tests/channel_claim.test.js` | ok | 1 | 0 | 0 |
| `tests/channel_evt_replay.test.js` | ok | 5 | 0 | 0 |
| `tests/channel_ids.test.js` | ok | 2 | 0 | 0 |
| `tests/channel_poll.test.js` | ok | 2 | 0 | 0 |
| `tests/channel_replies.test.js` | ok | 2 | 0 | 0 |
| `tests/checker.test.js` | ok | 25 | 0 | 0 |
| `tests/cli_flags.test.js` | ok | 3 | 0 | 0 |
| `tests/cli_guard.test.js` | ok | 12 | 0 | 0 |
| `tests/cli_run.test.js` | ok | 8 | 0 | 0 |
| `tests/clone_ref_param.test.js` | ok | 8 | 0 | 0 |
| `tests/clone_reference_native.test.js` | ok | 4 | 0 | 0 |
| `tests/closure_capture_scope.test.js` | ok | 4 | 0 | 0 |
| `tests/closure_int128.test.js` | ok | 2 | 0 | 0 |
| `tests/closure_result_native.test.js` | ok | 5 | 0 | 0 |
| `tests/closure_returns.test.js` | ok | 4 | 0 | 0 |
| `tests/closure_vec_local.test.js` | ok | 3 | 0 | 0 |
| `tests/closures.test.js` | ok | 14 | 0 | 0 |
| `tests/collections_borrow.test.js` | ok | 6 | 0 | 0 |
| `tests/collections_natives.test.js` | ok | 3 | 0 | 0 |
| `tests/colls_iter_bounds.test.js` | ok | 20 | 0 | 0 |
| `tests/colls_iter_more.test.js` | ok | 4 | 0 | 0 |
| `tests/colls_numeric.test.js` | ok | 4 | 0 | 0 |
| `tests/concurrency_bool_native.test.js` | ok | 7 | 0 | 0 |
| `tests/concurrency_bool_trylock.test.js` | ok | 24 | 0 | 0 |
| `tests/concurrency_payloads.test.js` | ok | 32 | 0 | 0 |
| `tests/concurrency_payloads_native.test.js` | ok | 8 | 0 | 0 |
| `tests/concurrency_threads.test.js` | ok | 102 | 0 | 0 |
| `tests/conformance.test.js` | ok | 17 | 0 | 0 |
| `tests/cons_list_linear.test.js` | ok | 5 | 0 | 0 |
| `tests/const_pattern.test.js` | ok | 4 | 0 | 0 |
| `tests/crash_handlers.test.js` | ok | 5 | 0 | 0 |
| `tests/crypto.test.js` | ok | 22 | 0 | 0 |
| `tests/crypto_llvm_refusal.test.js` | ok | 2 | 0 | 0 |
| `tests/crypto_vectors.test.js` | ok | 9 | 0 | 0 |
| `tests/debugfont_glyphs.test.js` | ok | 1 | 0 | 0 |
| `tests/decimal_overflow_native.test.js` | ok | 11 | 0 | 0 |
| `tests/definite_assignment.test.js` | ok | 22 | 0 | 0 |
| `tests/delta1021.test.js` | ok | 17 | 0 | 0 |
| `tests/destructure.test.js` | ok | 4 | 0 | 0 |
| `tests/device_abi_machine.test.js` | ok | 4 | 0 | 0 |
| `tests/device_front_guard.test.js` | ok | 7 | 0 | 0 |
| `tests/device_gate.test.js` | ok | 13 | 0 | 0 |
| `tests/device_invalid_run.test.js` | ok | 8 | 0 | 0 |
| `tests/device_rotation_skip.test.js` | ok | 5 | 0 | 0 |
| `tests/device_tests_lifecycle.test.js` | ok | 13 | 0 | 0 |
| `tests/diagnostic_cascades.test.js` | ok | 4 | 0 | 0 |
| `tests/diagnostics_dogfood.test.js` | ok | 4 | 0 | 0 |
| `tests/dist.test.js` | ok | 2 | 0 | 0 |
| `tests/dist_imports.test.js` | ok | 2 | 0 | 0 |
| `tests/docs_examples.test.js` | ok | 138 | 0 | 0 |
| `tests/docs_transcripts.test.js` | FAIL | 15 | 2 | 0 |
| `tests/emu_menu_pass.test.js` | ok | 2 | 0 | 0 |
| `tests/emutls.test.js` | ok | 1 | 0 | 0 |
| `tests/enum_assoc_fn_parity.test.js` | ok | 7 | 0 | 0 |
| `tests/enum_reference_provenance.test.js` | ok | 7 | 0 | 0 |
| `tests/epipe_exit.test.js` | ok | 6 | 0 | 0 |
| `tests/example_filestats.test.js` | ok | 2 | 0 | 0 |
| `tests/exit_after_drain.test.js` | ok | 3 | 0 | 0 |
| `tests/export_fn_js_refusal.test.js` | ok | 4 | 0 | 0 |
| `tests/extern_callbacks_scalar.test.js` | ok | 22 | 0 | 0 |
| `tests/extern_dup_sig.test.js` | ok | 2 | 0 | 0 |
| `tests/extern_js.test.js` | ok | 14 | 0 | 0 |
| `tests/fallback_cases.test.js` | skip only | 0 | 0 | 1 |
| `tests/ffi_dlopen.test.js` | ok | 7 | 0 | 0 |
| `tests/field_store_reference.test.js` | ok | 12 | 0 | 0 |
| `tests/fmath_bounds.test.js` | ok | 8 | 0 | 0 |
| `tests/fmath_colls.test.js` | ok | 4 | 0 | 0 |
| `tests/fmath_math.test.js` | ok | 9 | 0 | 0 |
| `tests/fmt_idempotent.test.js` | ok | 5 | 0 | 0 |
| `tests/fontdraw_atlas.test.js` | ok | 1 | 0 | 0 |
| `tests/fontdraw_cache.test.js` | ok | 3 | 0 | 0 |
| `tests/fontprobe.test.js` | ok | 4 | 0 | 0 |
| `tests/for_snapshot.test.js` | ok | 4 | 0 | 0 |
| `tests/format_formatter.test.js` | ok | 17 | 0 | 0 |
| `tests/format_idempotence.test.js` | ok | 3 | 0 | 0 |
| `tests/frontend_codes.test.js` | ok | 4 | 0 | 0 |
| `tests/frontend_diagnostics.test.js` | ok | 23 | 0 | 0 |
| `tests/frontend_messages.test.js` | ok | 10 | 0 | 0 |
| `tests/fs_read_range.test.js` | ok | 4 | 0 | 0 |
| `tests/fs_root_parity.test.js` | ok | 1 | 0 | 0 |
| `tests/fs_symlink.test.js` | ok | 3 | 0 | 0 |
| `tests/fs_utf8.test.js` | ok | 2 | 0 | 0 |
| `tests/fuzz_grammar.test.js` | ok | 6 | 0 | 0 |
| `tests/fuzz_ownership.test.js` | ok | 2 | 0 | 0 |
| `tests/game_collide.test.js` | TIMEOUT at 100 s (0 passed before the kill); rerun alone at 600 s: ok, 14 passed, 0 failed, 190 s | 0 | 0 | 0 |
| `tests/game_mini.test.js` | ok | 6 | 0 | 0 |
| `tests/game_particles.test.js` | ok | 11 | 0 | 0 |
| `tests/game_physics.test.js` | TIMEOUT at 100 s (0 passed before the kill); rerun alone at 600 s: ok, 20 passed, 0 failed, 316 s | 0 | 0 | 0 |
| `tests/game_scene.test.js` | ok | 18 | 0 | 0 |
| `tests/game_tween.test.js` | ok | 11 | 0 | 0 |
| `tests/game_webhost.test.js` | ok | 19 | 0 | 0 |
| `tests/generics.test.js` | ok | 17 | 0 | 0 |
| `tests/gfx-backends.test.js` | ok | 10 | 0 | 0 |
| `tests/gfx.test.js` | ok | 3 | 0 | 0 |
| `tests/gfx_apps.test.js` | ok | 6 | 0 | 0 |
| `tests/gfx_blit_rect.test.js` | ok | 2 | 0 | 0 |
| `tests/gfx_shim_refusal.test.js` | ok | 3 | 0 | 0 |
| `tests/gfx_surface_gen.test.js` | ok | 1 | 0 | 0 |
| `tests/gfx_wasm_apps.test.js` | TIMEOUT at 100 s (0 passed before the kill); rerun alone at 600 s: ok, 3 passed, 0 failed, 157 s | 0 | 0 | 0 |
| `tests/gl.test.js` | ok | 6 | 0 | 0 |
| `tests/gl_wasm.test.js` | TIMEOUT at 100 s (0 passed before the kill); rerun alone at 600 s: ok, 13 passed, 0 failed, 184 s | 0 | 0 | 0 |
| `tests/gl_wasm_host_release.test.js` | ok | 8 | 0 | 0 |
| `tests/glmath_edge.test.js` | ok | 4 | 0 | 0 |
| `tests/glyphatlas_gate.test.js` | ok | 2 | 0 | 0 |
| `tests/gpu_scene_labels.test.js` | ok | 1 | 0 | 0 |
| `tests/gpu_textures.test.js` | ok | 1 | 0 | 0 |
| `tests/host_handles_events.test.js` | ok | 3 | 0 | 0 |
| `tests/img_native_trap.test.js` | ok | 1 | 0 | 0 |
| `tests/input_checks.test.js` | ok | 4 | 0 | 0 |
| `tests/integer_inline_native.test.js` | ok | 7 | 0 | 0 |
| `tests/internal_error_report.test.js` | ok | 6 | 0 | 0 |
| `tests/interp-fat-frames.test.js` | ok | 3 | 0 | 0 |
| `tests/interp.test.js` | ok | 8 | 0 | 0 |
| `tests/interpreter.test.js` | ok | 20 | 0 | 0 |
| `tests/interpreter_local_fastpath.test.js` | ok | 3 | 0 | 0 |
| `tests/interpreter_scalar_plan.test.js` | ok | 5 | 0 | 0 |
| `tests/iofs_natives.test.js` | ok | 4 | 0 | 0 |
| `tests/ir.test.js` | ok | 15 | 0 | 0 |
| `tests/ir_globalvar.test.js` | ok | 3 | 0 | 0 |
| `tests/itemize.test.js` | ok | 2 | 0 | 0 |
| `tests/iter.test.js` | ok | 27 | 0 | 0 |
| `tests/iter_adapters.test.js` | ok | 4 | 0 | 0 |
| `tests/js-stack-trap.test.js` | ok | 3 | 0 | 0 |
| `tests/js_block_shadow.test.js` | ok | 2 | 0 | 0 |
| `tests/js_crypto.test.js` | ok | 5 | 0 | 0 |
| `tests/js_crypto_trap.test.js` | ok | 1 | 0 | 0 |
| `tests/js_fast_ints.test.js` | ok | 1 | 0 | 0 |
| `tests/js_guard_match.test.js` | ok | 6 | 0 | 0 |
| `tests/js_loop_body_tail.test.js` | ok | 2 | 0 | 0 |
| `tests/js_native_routing.test.js` | ok | 2 | 0 | 0 |
| `tests/js_negative_zero.test.js` | ok | 2 | 0 | 2 |
| `tests/js_number_locals.test.js` | ok | 5 | 0 | 2 |
| `tests/js_tuple_assign.test.js` | ok | 6 | 0 | 0 |
| `tests/json-mirror.test.js` | ok | 2 | 0 | 0 |
| `tests/json_decimal.test.js` | ok | 1 | 0 | 0 |
| `tests/json_natives.test.js` | ok | 3 | 0 | 0 |
| `tests/keygen_keeps_keys.test.js` | ok | 4 | 0 | 0 |
| `tests/kit.test.js` | ok | 2 | 0 | 0 |
| `tests/kit_hit_space.test.js` | ok | 1 | 0 | 0 |
| `tests/kit_layout_trap.test.js` | ok | 1 | 0 | 0 |
| `tests/kit_nested.test.js` | ok | 1 | 0 | 0 |
| `tests/kit_surface.test.js` | ok | 1 | 0 | 0 |
| `tests/kitdraw.test.js` | ok | 2 | 0 | 0 |
| `tests/kitfont_ink.test.js` | ok | 2 | 0 | 0 |
| `tests/kitwidgets.test.js` | ok | 5 | 0 | 0 |
| `tests/leak_zero.test.js` | ok | 3 | 0 | 0 |
| `tests/lexer.test.js` | ok | 12 | 0 | 0 |
| `tests/lexer_number_suffix.test.js` | ok | 3 | 0 | 0 |
| `tests/lexer_tuple_index.test.js` | ok | 4 | 0 | 0 |
| `tests/llvm_coerce_opt.test.js` | ok | 2 | 0 | 0 |
| `tests/llvm_sigpipe.test.js` | ok | 2 | 0 | 0 |
| `tests/lsp.test.js` | ok | 6 | 0 | 0 |
| `tests/lsp_keywords.test.js` | ok | 4 | 0 | 0 |
| `tests/lsp_parity.test.js` | ok | 18 | 0 | 0 |
| `tests/lsp_robust.test.js` | ok | 1 | 0 | 0 |
| `tests/macro_field_key.test.js` | ok | 4 | 0 | 0 |
| `tests/macro_ident_member.test.js` | ok | 7 | 0 | 0 |
| `tests/macros.test.js` | ok | 8 | 0 | 0 |
| `tests/map_persistent_native.test.js` | ok | 11 | 0 | 0 |
| `tests/match_expr_return.test.js` | ok | 3 | 0 | 0 |
| `tests/match_shadowing.test.js` | ok | 5 | 0 | 0 |
| `tests/math_natives.test.js` | ok | 3 | 0 | 0 |
| `tests/member_visibility.test.js` | ok | 10 | 0 | 0 |
| `tests/method_receiver_reference.test.js` | ok | 7 | 0 | 0 |
| `tests/methods.test.js` | ok | 15 | 0 | 0 |
| `tests/module_shadowing.test.js` | ok | 10 | 0 | 0 |
| `tests/module_vars.test.js` | ok | 38 | 0 | 0 |
| `tests/modules.test.js` | ok | 35 | 0 | 0 |
| `tests/multiline_strings.test.js` | ok | 5 | 0 | 0 |
| `tests/mutable_aggregate_reference_provenance.test.js` | ok | 3 | 0 | 0 |
| `tests/native_channels.test.js` | ok | 18 | 0 | 0 |
| `tests/native_perf.test.js` | ok | 13 | 0 | 0 |
| `tests/native_perf2.test.js` | ok | 2 | 0 | 0 |
| `tests/native_threads.test.js` | ok | 14 | 0 | 0 |
| `tests/nested_exhaustiveness.test.js` | ok | 4 | 0 | 0 |
| `tests/net_tcp.test.js` | ok | 4 | 0 | 0 |
| `tests/net_timeout.test.js` | ok | 4 | 0 | 0 |
| `tests/network.test.js` | ok | 12 | 0 | 0 |
| `tests/network_limits.test.js` | ok | 3 | 0 | 0 |
| `tests/no_network_imports.test.js` | ok | 4 | 0 | 0 |
| `tests/nul_literal_native.test.js` | ok | 3 | 0 | 0 |
| `tests/optional_chain.test.js` | ok | 5 | 0 | 0 |
| `tests/optional_composite_literals.test.js` | ok | 5 | 0 | 0 |
| `tests/optional_fold.test.js` | ok | 4 | 0 | 0 |
| `tests/optional_literal_consumers.test.js` | ok | 4 | 0 | 0 |
| `tests/optional_literal_native.test.js` | ok | 11 | 0 | 0 |
| `tests/optional_match.test.js` | ok | 4 | 0 | 0 |
| `tests/optional_reference_provenance.test.js` | ok | 5 | 0 | 0 |
| `tests/optional_vec_inference.test.js` | ok | 3 | 0 | 0 |
| `tests/or_else_present.test.js` | ok | 4 | 0 | 0 |
| `tests/or_else_type.test.js` | ok | 4 | 0 | 0 |
| `tests/or_pattern_bindings.test.js` | ok | 4 | 0 | 0 |
| `tests/os_args.test.js` | ok | 8 | 0 | 0 |
| `tests/os_args_exit.test.js` | ok | 11 | 0 | 0 |
| `tests/overflow_fold.test.js` | ok | 3 | 0 | 0 |
| `tests/ownership.test.js` | ok | 35 | 0 | 0 |
| `tests/ownership_early_return.test.js` | ok | 4 | 0 | 0 |
| `tests/package.test.js` | ok | 15 | 0 | 0 |
| `tests/package_cache.test.js` | ok | 9 | 0 | 0 |
| `tests/package_compiler_parity.test.js` | ok | 4 | 0 | 0 |
| `tests/parser.test.js` | ok | 14 | 0 | 0 |
| `tests/parser_depth.test.js` | ok | 8 | 0 | 0 |
| `tests/perf_bench.test.js` | ok | 2 | 0 | 0 |
| `tests/perm_proof.test.js` | ok | 2 | 0 | 0 |
| `tests/perm_states.test.js` | ok | 2 | 0 | 1 |
| `tests/picked_names.test.js` | skip only | 0 | 0 | 1 |
| `tests/pipe_close.test.js` | ok | 3 | 0 | 0 |
| `tests/pow_float.test.js` | ok | 2 | 0 | 0 |
| `tests/prelude_load_errors.test.js` | ok | 12 | 0 | 0 |
| `tests/process_spawn.test.js` | ok | 11 | 0 | 0 |
| `tests/pub_impl.test.js` | ok | 4 | 0 | 0 |
| `tests/reactive_web.test.js` | ok | 2 | 0 | 0 |
| `tests/ref_escape.test.js` | ok | 9 | 0 | 0 |
| `tests/ref_std_natives.test.js` | ok | 6 | 0 | 0 |
| `tests/reference.test.js` | ok | 146 | 0 | 0 |
| `tests/reference_provenance.test.js` | ok | 6 | 0 | 0 |
| `tests/reflect.test.js` | ok | 8 | 0 | 0 |
| `tests/release_fixes.test.js` | ok | 12 | 0 | 0 |
| `tests/relocatable_fs.test.js` | ok | 3 | 0 | 0 |
| `tests/reserved_words.test.js` | ok | 4 | 0 | 0 |
| `tests/result_inferred.test.js` | ok | 4 | 0 | 0 |
| `tests/result_payload_safety.test.js` | ok | 6 | 0 | 0 |
| `tests/result_runtime_identity.test.js` | ok | 4 | 0 | 0 |
| `tests/round8_reference_defects.test.js` | ok | 6 | 0 | 0 |
| `tests/round9_semantics.test.js` | ok | 7 | 0 | 0 |
| `tests/router_stack.test.js` | ok | 1 | 0 | 0 |
| `tests/rt_cache_contention.test.js` | ok | 2 | 0 | 0 |
| `tests/run_marker.test.js` | skip only | 0 | 0 | 1 |
| `tests/runtime_audit_cache.test.js` | ok | 1 | 0 | 0 |
| `tests/runtime_includes.test.js` | ok | 2 | 0 | 0 |
| `tests/runtime_integer_bounds.test.js` | ok | 10 | 0 | 0 |
| `tests/screen_orientation.test.js` | ok | 1 | 0 | 0 |
| `tests/screen_resize.test.js` | ok | 1 | 0 | 0 |
| `tests/sensor_kinds.test.js` | skip only | 0 | 0 | 1 |
| `tests/serve_fallback.test.js` | ok | 1 | 0 | 0 |
| `tests/sha256_native_vectors.test.js` | ok | 5 | 0 | 0 |
| `tests/shadow_silhouette.test.js` | ok | 1 | 0 | 0 |
| `tests/shape_corpus.test.js` | ok | 5 | 0 | 0 |
| `tests/shape_split.test.js` | ok | 5 | 0 | 0 |
| `tests/site/boot_wasm_wasi.test.js` | ok | 1 | 0 | 0 |
| `tests/site/fake_dom_api.test.js` | ok | 5 | 0 | 0 |
| `tests/site/fake_dom_canvas.test.js` | ok | 4 | 0 | 0 |
| `tests/site/fake_dom_html.test.js` | ok | 6 | 0 | 0 |
| `tests/site/meta_prerender.test.js` | ok | 1 | 0 | 0 |
| `tests/site/paths.test.js` | ok | 2 | 0 | 0 |
| `tests/site/reactive.test.js` | ok | 2 | 0 | 0 |
| `tests/site/route_safety.test.js` | ok | 4 | 0 | 0 |
| `tests/site/selector.test.js` | ok | 3 | 0 | 0 |
| `tests/site/selector_build.test.js` | ok | 3 | 0 | 0 |
| `tests/site/selector_chrome.test.js` | ok | 1 | 0 | 0 |
| `tests/site/serve_fallback.test.js` | ok | 2 | 0 | 0 |
| `tests/sqlite.test.js` | ok | 6 | 0 | 1 |
| `tests/sqlite_shim_abi.test.js` | ok | 1 | 0 | 0 |
| `tests/sqlite_shim_stat.test.js` | ok | 5 | 0 | 0 |
| `tests/stack_exhaustion.test.js` | ok | 16 | 0 | 0 |
| `tests/stack_slots_native.test.js` | ok | 20 | 0 | 0 |
| `tests/stack_trap.test.js` | ok | 17 | 0 | 0 |
| `tests/std_all_differential.test.js` | ok | 87 | 0 | 0 |
| `tests/std_audit.test.js` | ok | 8 | 0 | 0 |
| `tests/std_binary_u8.test.js` | ok | 3 | 0 | 0 |
| `tests/std_case_shape.test.js` | ok | 1 | 0 | 0 |
| `tests/std_differential.test.js` | ok | 4 | 0 | 0 |
| `tests/std_error_helpers.test.js` | ok | 3 | 0 | 0 |
| `tests/std_llvm.test.js` | TIMEOUT at 100 s (0 passed before the kill); rerun alone at 600 s: ok, 225 passed, 0 failed, 236 s | 0 | 0 | 0 |
| `tests/std_plain_return.test.js` | ok | 14 | 0 | 0 |
| `tests/std_unicode_case.test.js` | ok | 1 | 0 | 0 |
| `tests/stdcrypto.test.js` | ok | 18 | 0 | 0 |
| `tests/stdlib.test.js` | ok | 6 | 0 | 0 |
| `tests/stdlib_io_data.test.js` | ok | 10 | 0 | 0 |
| `tests/stdlib_modules.test.js` | ok | 1 | 0 | 0 |
| `tests/stdlib_registry.test.js` | ok | 13 | 0 | 0 |
| `tests/stdlib_ruu.test.js` | ok | 9 | 0 | 0 |
| `tests/stdlib_vec.test.js` | ok | 4 | 0 | 0 |
| `tests/stdruu_ext.test.js` | ok | 76 | 0 | 5 |
| `tests/str_cmp_free.test.js` | ok | 3 | 0 | 0 |
| `tests/string_append.test.js` | ok | 1 | 0 | 0 |
| `tests/string_append_native.test.js` | ok | 4 | 0 | 0 |
| `tests/string_classes.test.js` | ok | 1 | 0 | 0 |
| `tests/string_free.test.js` | ok | 7 | 0 | 0 |
| `tests/string_hole_quotes.test.js` | ok | 4 | 0 | 0 |
| `tests/string_lines_crlf.test.js` | ok | 4 | 0 | 0 |
| `tests/string_natives.test.js` | ok | 3 | 0 | 0 |
| `tests/struct_reference_provenance.test.js` | ok | 4 | 0 | 0 |
| `tests/sysfont.test.js` | ok | 1 | 0 | 1 |
| `tests/test_runner_limits.test.js` | ok | 2 | 0 | 0 |
| `tests/testing_eq.test.js` | ok | 2 | 0 | 0 |
| `tests/text_vecs.test.js` | ok | 4 | 0 | 0 |
| `tests/time_out_of_range_trap.test.js` | ok | 18 | 0 | 0 |
| `tests/time_testing_natives.test.js` | ok | 4 | 0 | 0 |
| `tests/tls_https.test.js` | ok | 9 | 0 | 0 |
| `tests/touch_cursor.test.js` | ok | 2 | 0 | 0 |
| `tests/trait_objects.test.js` | ok | 10 | 0 | 0 |
| `tests/traits.test.js` | ok | 18 | 0 | 0 |
| `tests/trap_relative_paths.test.js` | ok | 2 | 0 | 0 |
| `tests/try.test.js` | ok | 9 | 0 | 0 |
| `tests/ttf_cff.test.js` | ok | 2 | 0 | 0 |
| `tests/ttf_cmap12.test.js` | ok | 3 | 0 | 0 |
| `tests/tuple_reference_provenance.test.js` | ok | 5 | 0 | 0 |
| `tests/tutorial.test.js` | ok | 23 | 0 | 0 |
| `tests/type_name_roundtrip.test.js` | ok | 3 | 0 | 0 |
| `tests/unit_if_native.test.js` | ok | 5 | 0 | 0 |
| `tests/unit_match_fourway.test.js` | ok | 16 | 0 | 0 |
| `tests/unwrap_or_type.test.js` | ok | 3 | 0 | 0 |
| `tests/vec.test.js` | ok | 13 | 0 | 0 |
| `tests/vec_alias.test.js` | ok | 33 | 0 | 0 |
| `tests/vec_drop.test.js` | ok | 6 | 0 | 0 |
| `tests/vec_drop_for.test.js` | ok | 3 | 0 | 0 |
| `tests/vec_drop_params.test.js` | ok | 6 | 0 | 0 |
| `tests/vec_element_copy.test.js` | ok | 6 | 0 | 0 |
| `tests/vec_free.test.js` | ok | 4 | 0 | 0 |
| `tests/vec_grow.test.js` | ok | 6 | 0 | 0 |
| `tests/vec_slot_order.test.js` | ok | 4 | 0 | 0 |
| `tests/vec_user_impl_parity.test.js` | ok | 5 | 0 | 0 |
| `tests/vendor_refusal_targets.test.js` | ok | 3 | 0 | 0 |
| `tests/vendor_text_link.test.js` | ok | 8 | 0 | 0 |
| `tests/wasm-pointer-dpr.test.js` | ok | 4 | 0 | 0 |
| `tests/wasm-reactor-resize.test.js` | ok | 3 | 0 | 0 |
| `tests/wasm-runtime.test.js` | ok | 2 | 0 | 0 |
| `tests/wasm_build_failure.test.js` | ok | 2 | 0 | 0 |
| `tests/wasm_gc.test.js` | ok | 3 | 0 | 0 |
| `tests/wasm_harness_guards.test.js` | ok | 4 | 0 | 0 |
| `tests/wasm_leak.test.js` | ok | 1 | 0 | 0 |
| `tests/wasm_pipe_drain.test.js` | ok | 3 | 0 | 0 |
| `tests/wasm_refusal_name.test.js` | ok | 1 | 0 | 0 |
| `tests/wasm_stack_limit.test.js` | ok | 2 | 0 | 0 |
| `tests/wasm_strip.test.js` | ok | 5 | 0 | 0 |
| `tests/web_host_audio_dispose.test.js` | ok | 5 | 0 | 0 |
| `tests/web_host_release.test.js` | ok | 5 | 0 | 0 |
| `tests/web_ui.test.js` | ok | 3 | 0 | 0 |
| `tests/widget_resources.test.js` | ok | 6 | 0 | 0 |
| `tests/worker_exit_output.test.js` | ok | 2 | 0 | 0 |
| `tests/workflow_builds.test.js` | ok | 6 | 0 | 0 |
| `tests/wrapper_host.test.js` | skip only | 0 | 0 | 2 |
| `tests/wss.test.js` | ok | 3 | 0 | 0 |

`tests/game_collide.test.js` was killed at 100 s with no test printed. Rerun alone at 600 s it finished in 190 s with exit 0, 14 passed and 0 failed, so the 100 s bound was the sweep's limit and not a hang. The rerun ran outside R1 and its counts are not in the totals above.

`tests/game_physics.test.js` was killed at 100 s with no test printed. Rerun alone at 600 s it finished in 316 s with exit 0, 20 passed and 0 failed, so the 100 s bound was the sweep's limit and not a hang. The rerun ran outside R1 and its counts are not in the totals above.

`tests/gfx_wasm_apps.test.js` was killed at 100 s with no test printed. Rerun alone at 600 s it finished in 157 s with exit 0, 3 passed and 0 failed, so the 100 s bound was the sweep's limit and not a hang. The rerun ran outside R1 and its counts are not in the totals above.

`tests/gl_wasm.test.js` was killed at 100 s with no test printed. Rerun alone at 600 s it finished in 184 s with exit 0, 13 passed and 0 failed, so the 100 s bound was the sweep's limit and not a hang. The rerun ran outside R1 and its counts are not in the totals above.

`tests/std_llvm.test.js` was killed at 100 s with no test printed. Rerun alone at 600 s it finished in 236 s with exit 0, 225 passed and 0 failed, so the 100 s bound was the sweep's limit and not a hang. The rerun ran outside R1 and its counts are not in the totals above.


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
