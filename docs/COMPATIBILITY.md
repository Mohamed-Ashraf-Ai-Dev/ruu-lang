# Compatibility matrix

This is the living matrix. `docs/COMPATIBILITY-1.0.0.md` is the frozen snapshot of what was true when
the v1.0.0 tag went on, and it is not updated again; anything after that tag is recorded here. Where
the two disagree about the tag itself, the 1.0.0 file wins, because a snapshot that gets edited stops
being one. Where they disagree about anything since, this file wins, because it is the one that moves.

What this document is: one row per claim about what Ruu supports, on which platform, and what has
actually been run to prove it. It exists because the failure this project keeps repeating is a claim
with no run behind it - a gate nobody has seen refuse, a suite that reported green because nothing
ran, a mode named for a shape it does not exercise.

Every row carries the tree it was measured on. **A row is a statement about one tree**, and a number
from another tree is a different claim. Where the evidence is a CI job, the job is named; where it is
a test file that this lane ran on the tree below, it says so; where there is no evidence, the row
says untested rather than leaving a blank to be read as support.

This document itself is committed on `b742c11c` (current main when it was written). That is where it
is written, not what it measures: the rows below name the tree each one was measured on.

Two measured trees, and every row names the one it belongs to.

**`7ee7631f`** is the newest commit this lane can build; it has no credentials to fetch a newer main.
A row on `7ee7631f` is a claim about `7ee7631f` and nothing above it.

**`6d12186e`** is `7ee7631f` plus five commits of this lane's own tests and one product fix (the
interpreter's `callFn` name resolution and the llvm contract site). Rows whose evidence is the
four-backend fixtures are claims about `6d12186e`, because those fixtures do not exist in `7ee7631f`.
Writing them as `7ee7631f` rows would be the exact error this document exists to prevent: a test
named as evidence for a tree it is not in.

## How to read the status column

| status | meaning |
| --- | --- |
| tested here | this lane ran it on the tree the row names, and can name the file and the command |
| tested in CI | a job in `.github/workflows/` runs it; named in the evidence column |
| test exists, not run here | a test file asserts it, but neither this lane nor a named job ran it on the tree the row names |
| partial | it works with a stated limit, and the limit is in the evidence column |
| unsupported | the compiler refuses it; the refusal is the evidence |
| **untested** | nothing has been run. Not "probably fine" |

## Backends

Four runtimes consume one front end (lexer, parser, checker, ownership, definite assignment, IR
lowering, constant folding). A defect in that shared front end is invisible to every differential,
because all four runtimes see the same input: the only instrument that can catch one is an oracle
written from the docs rather than from the compiler.

| backend | status | evidence | tree |
| --- | --- | --- | --- |
| interpreter | tested here | `tests/reference.test.js` 148/148, `tests/docs_examples.test.js` 138/138 | `7ee7631f` |
| js (node 22) | tested here | `tests/backend-js.test.js` 24/24 | `7ee7631f` |
| llvm (native x86_64 linux) | tested here | four-backend fixtures in `tests/contract_name_matrix.test.js`, `tests/js_divergences.test.js`, `tests/iter_old_contract.test.js`, `tests/struct_tostring.test.js`; needs zig | `6d12186e` |
| wasm (wasm32-wasi, node host) | tested here | the same fixtures, wasm column | `6d12186e` |
| llvm and wasm as ONE generator | tested here | `compiler/backend/wasm.js` imports `llvmInternals` from `compiler/backend/llvm.js`; a green on both is one witness seen twice, not two | `7ee7631f` |

**The wasm split, which a single "wasm: tested" cell would overclaim.** Ruu owns the lowering (shared
with llvm) and the node/WASI boundary harness. Ruu does not own the assembler or the linker: those are
zig's stages, reached through `zig cc`, and nothing in this repository's test suite exercises them
independently of a working zig. Three surfaces, three different evidences, so they are three rows.

| wasm surface | status | evidence |
| --- | --- | --- |
| shared lowering reaching a wasm module | tested here | the four-backend fixtures above (`6d12186e`) |
| node/WASI boundary (harness, imports, exit status) | tested here | `tests/js_divergences.test.js` (exit status and empty stdout on a failing program), `tests/struct_tostring.test.js` - both on `6d12186e` |
| zig's assembler and linker | **untested by us** | no test can reach it; a green wasm row assumes a working zig |

## Platforms

| platform | status | evidence | tree |
| --- | --- | --- | --- |
| Linux x86_64 (host, native) | tested here | every llvm row above; `tools/leak-check.mjs` peak-RSS runs | `7ee7631f`, `6d12186e` |
| Node 22 host for js and wasm artifacts | tested here | `tests/backend-js.test.js`; the wasm column | `7ee7631f`, `6d12186e` |
| Android emulator x86_64 | tested in CI | `.github/workflows/android-emulator.yml` (ubuntu-latest, KVM); APK build, install, screenshot, `primaryCpuAbi` recorded | `7ee7631f` |
| Android emulator arm64 | tested in CI | `.github/workflows/android-emulator-arm64.yml` (macos-14, i.e. an Apple Silicon host); emulated arm64, not a device | `7ee7631f` |
| Android frame budget | tested in CI | `.github/workflows/android-perf.yml` | `7ee7631f` |
| **Real Android device, arm64** | **untested** | - | never run on real hardware by any lane. This is the row the device caveat in every report refers to | `-` |
| **Real Android device, x86_64** | **untested** | - | | `-` |
| **Windows** | **untested** | - | no job, no run | `-` |
| **macOS (as a target, not a CI host)** | **untested** | - | macos-14 appears only as the arm64 emulator host | `-` |
| **iOS** | **untested** | - | | `-` |
| Browser-hosted wasm | **untested** | - | the wasm rows above are the node/WASI harness, not a browser | `-` |
| wasm32-wasi outside node | **untested** | - | no other runtime has been tried | `-` |

## Features

Grouped by the suite that asserts them. "Test exists, not run here" is the honest status for most of
the repository: there are several hundred test files and this lane ran the ones named in the rows it
marks tested here.

| area | status | evidence | tree |
| --- | --- | --- |
| contracts: require, ensure, old, invariants | tested here | `tests/contract_name_matrix.test.js` 6/6, `tests/iter_old_contract.test.js` 3/3, on all four backends | `6d12186e` |
| iterators (`iter` module) | tested here | `tests/iter_old_contract.test.js` (11 printed lines, four backends) | `6d12186e` |
| `to_string` of a struct | tested here | `tests/struct_tostring.test.js` (four backends) | `6d12186e` |
| integer overflow, division by zero, traps | tested here | the indep corpus on branch `test/independent-fuzz-v1`; not in this tree's suite | `58b0d445` |
| closures, `move` captures | partial | `tests/js_divergences.test.js`: js dies with the raw JavaScript error `Assignment to constant variable.` on a `move` closure that assigns to its capture, where the other three print 11 then 12 | `6d12186e` |
| trait objects from primitives | partial | `tests/js_divergences.test.js`: js builds and dies at run with `[internal] no implementation of 'show'`, llvm and wasm refuse at build | `6d12186e` |
| generics, traits, dyn, optionals, Result | test exists, not run here | `tests/generics.test.js`, `tests/traits.test.js`, `tests/trait_objects.test.js`, `tests/optional_*.test.js` | `7ee7631f` |
| stdlib: collections, string, math, decimal, time, crypto, json | test exists, not run here | `tests/stdlib*.test.js`, `tests/colls_*.test.js`, `tests/decimal_*.test.js`, `tests/crypto_*.test.js`, `tests/json_*.test.js` | `7ee7631f` |
| concurrency: threads, atomics, mutex, channels | test exists, not run here | `tests/concurrency_*.test.js`, `tests/native_threads.test.js` | `7ee7631f` |
| async and the structured-task extension | partial | refused on llvm and wasm with a located `E-BACKEND`; runs on interpreter and js (branch `test/independent-fuzz-v1`) | `58b0d445` |
| `gfx::read_back` + `img::from_pixels`: a drawn canvas becomes a PNG | partial | `tests/gfx_read_back.test.js` 2/2 on llvm with the host shim: a 4x4 canvas with a red square reads back as 16 pixels (`4278190335` then `255`), becomes an image handle and encodes and decodes to the same two pixels; a geometry-only canvas is `Err(gfx::no_surface)` rather than a buffer of transparent black, and a `Vec` shorter than `w*h` is `Err(img::bad_pixels)`. Cost measured at 2.6 ms per 512x512 read-back, which is save-shaped and not frame-shaped. `gfx::read_back` itself is on all four gfx copies (engine fb, plain `Vec`, wasm fb, web canvas); the `img::` half is host and Android like the rest of `img::`. The wasm-fb copy's refusal is pinned by `tests/gfx_fb_no_surface.test.js`: a canvas that draws nothing answers `Err(gfx::no_surface)` and `px_get` 0, where before it read the process-global framebuffer | `bf3afd30` |
| `img::` edit: `scale`, `crop`, `composite` | partial | `tests/img_edit.test.js` 3/3 on llvm, and the assertions are pixels rather than shapes: a 2x2 scaled to 4x4 samples by `(c * w) / dw` in both axes, a 1x2 crop is the source's column 1 top to bottom and a rectangle reaching past the edge answers 0, and `0xFF000080` over opaque black composites to `0x800000FF`. Same backend limit as the rest of `img::`: js and the interpreter trap with `img::unsupported_backend`, wasm refuses at build with a located `E-BACKEND` | `e146e3fb` |
| `img::` encode: `create`, `set_px`, `encode_png` | partial | `tests/img_encode.test.js` 2/2 on llvm: a 2x2 image encodes to a 78-byte PNG that `img::decode` reads back with all four pixels unchanged, and `encode_png(0)` is `Err(img::bad_handle)`. A `--target=x86_64-windows-gnu` build of the same program links a PE32+, and `tests/android_crosscompile.test.js` 3/3 builds the phone unit that refused `calloc`. The limit is the backend: js and the interpreter trap with `img::unsupported_backend`, wasm refuses the call at build with a located `E-BACKEND` | `07001bd5` |
| graphics, audio, input, fonts (gfx/gl/kit) | test exists, not run here | `tests/gfx*.test.js`, `tests/gl*.test.js`, `tests/kit*.test.js`, `tests/audio*.test.js` | `7ee7631f` |
| net, TLS, sqlite, process | test exists, not run here | `tests/net_*.test.js`, `tests/tls*.test.js`, `tests/sqlite*.test.js`, `tests/process_spawn.test.js` | `7ee7631f` |
| filesystem | test exists, not run here | `tests/fs_*.test.js`, `tests/relocatable_fs.test.js` | `7ee7631f` |
| memory: leak shapes | partial | `tools/leak-check.mjs`: five of its ten modes do not exercise the shape their name promises (`string`, `vecstring`, `structstring`, `closurevec`, `stringarg`), so their green rows are measurements of nothing | `7ee7631f` |
| memory: leak gate as a gate | partial | on `7ee7631f` the tool can fail only one way - a `freed` shape that leaks - and has no shape that must leak, so the gate on this tree has never been seen red. The tool itself can refuse: on `test/leak-gate-controls` (`1c0f69e6`, `7ee7631f` plus two commits) a retention control shape leaks and is reported, and the four real shapes report freed, so the project does have a gate that has been seen in both directions - just not on `7ee7631f` | `7ee7631f` |
| memory: real ARM64 device leak numbers | **untested** | - | `-` |

## Text: shaping, Arabic, and the bidi split

Shaped Arabic is the claim this project has spent the longest on, so it gets its own section rather
than a row in a feature table. The important thing a green Arabic suite does not tell you: the
shaper's own GSUB port handles six lookup types and not two of them, so a pass on Amiri exercises
none of the missing ones.

| claim | status | evidence | tree |
| --- | --- | --- | --- |
| GSUB substitution classes | partial | `compiler/stdruu/gsub.ruu:412` (`apply_sub`) handles type 1 (single), 2 (multiple), 4 (ligature), 5 (context, format 3 only), 6 (chain context, format 3 only) and 7 (extension). Types 3 (alternate) and 8 (reverse chaining) are not handled at all, so a green Arabic suite exercises neither | `7ee7631f` |
| shaping parity against HarfBuzz | tested here | `tests/arabic_hb/wide/README.md`: 43,274 HarfBuzz pairs checked, all match, 0 anchor gaps; 1,821 judged positions differ in 0 cases at 12, 16, 24 and 64 px (worst 0.0152 px). Measured on `amiri_subset_wide.ttf`, which is **not** the shipped font | `7ee7631f` |
| the shipped face, Arabic Extended-A U+08A0-08FF | unsupported | 0 of the 84 assigned code points are in the shipped subset. The wide asset carries 37 of 84; the other 47 are absent from Amiri 1.002 itself, so no subset of that face can carry them (`tests/arabic_hb/wide/README.md` coverage table) | `7ee7631f` |
| the text measuring path | test exists, not run here | `shape::measure_ltr`/`measure_rtl` feed `kittext_gpu::build_metrics`, kerning, ligatures and Arabic shaping included (`docs/KIT.md:174-182`); `tests/kit_shaped_text.test.js` asserts that shaped metrics from a real face reach `kit::layout` | `7ee7631f` |
| the bidi run split | partial | `compiler/stdruu/bidi.ruu:151-166`: Arabic-Indic digits U+0660-0669, extended digits U+06F0-06F9, number signs U+0600-0605, the separators U+066B/U+066C and end of ayah U+06DD are excluded from the RTL range, so a number is split off the run and laid beside it - an ayah number sits beside its ring, not inside the reversed run. Not implemented: the rest of UAX#9. No embedding or override (LRE/RLE/PDF/isolates), no bracket pairing (BD16), and marks (NSM) and punctuation (ON, ET, CS) in these ranges still count as strong RTL, which only changes the answer when one of them is the first character | `7ee7631f` |
| shaped Arabic on a device screen | tested in CI, emulator only | `tools/emu.sh` `arabic_stage`: `examples/android-arabic` draws one word through `gfxtext::text` - the ordinary call an app makes - and asserts five things: both checksums present, they differ, the shaped checksum is stable across two draws, and the dispatch equals `shapedraw::draw_rtl` at the same box and anchor. Two negative controls delete a line from the capture and require the reader to go red. Run by `.github/workflows/android-emulator.yml` on an x86_64 AVD; the arm64 job runs the same script on a macos-14 host | `7ee7631f` |
| shaped Arabic on real hardware | **untested** | - | `-` |
| Arabic Extended-A on any device | **untested** | - | `-` |
| bidi beyond the level pass (embeddings, isolates, brackets) | unsupported | the "what is NOT implemented" list at `compiler/stdruu/bidi.ruu:162-166` | `7ee7631f` |

## Physics

A 2D rigid-body engine in plain Ruu (`compiler/stdruu/physics.ruu`), no host calls and no clock, so it
runs the same on the interpreter, js and the native backends. The numbers below are all on the js
backend, which is the one every behaviour fixture is compared on.

| claim | status | evidence | tree |
| --- | --- | --- | --- |
| the solver | exists, with a measured cost limit | sequential impulses with warm starting, a 2x2 block solve for two-point manifolds, restitution, friction, a position pass, per-island adaptive velocity iterations and island sleeping (`docs/GAME_PHYSICS.md:1064`). The cost limit is the 36-body cliff (`docs/GAME_PHYSICS.md:136-160`): 300 steps of a 4x4 grid (16 bodies) take 4.7 s, a 6x6 grid (36 bodies) over 100 s, while `physics_bench` is linear in bodies (3.07 s at 16, 6.96 at 36, 11.05 at 60) - the cost is the adaptive top-up, not the backend | `7ee7631f` |
| the drift rule | measured, and rejected | three stopping rules measured on the 6x6 grid, none helps: an entry criterion on the sleep path's quiet streak changes nothing; a stagnation rule that breaks when a ten-iteration block fails to cut the worst residual by a tenth fires but leaves 4x10 and 10x10 awake; a fraction on the position correction cannot feed velocity back. Ten base iterations leave the island at 0.0553 units/s and four more blocks end at 0.0511, about 8% | `7ee7631f` |
| stability at ten velocity iterations | measured, with a stated limit | 900 steps, js, an asymmetric stack of 1x1 boxes (each offset 0.02 and rotated 0.01 rad): 6 and 10 boxes settle and sleep; 16 boxes topple at 10/4 (slide 12.8, angle 1.57) and hold at 16/8 (slide 0.003); 20 boxes slide 2.56 and never sleep; 24 explode at 10/4 and stand at 16/8 (slide 0.96, still awake). The default stays 10/4 and a tower above about ten boxes must call `set_iterations(&mut w, 16, 8)` | `7ee7631f` |
| the save format | absent | `compiler/stdruu/physics.ruu` has no save, snapshot or serialize entry point; a game that persists a world writes its own format | `7ee7631f` |
| fixtures that produce no verdict | measured | 19 of the 28 fixtures under `tests/game/` contain no PASS/FAIL line at all - they print measurements or nothing - among them `physics_bench.ruu` and `physics_fuzz.ruu`. `tests/game_physics.test.js` still gives them a verdict by comparing every backend's output byte for byte against the interpreter, which is agreement, not an expected value | `7ee7631f` |
| fixtures that pin a defect | measured | `physics_order.ruu` is asserted to print `FAILS 2` and `physics_spin_tunnel.ruu` records a tunnelling defect with its controls, so both stay green while the defect lives. A red there means the defect changed, not that the requirement broke | `7ee7631f` |
| physics on the native tiers | test exists, not run here | `game_physics.test.js` compares js, llvm and wasm output byte for byte; the wall-clock numbers above are js only | `7ee7631f` |

## What this document cannot tell you

- Anything about a tree newer than `7ee7631f`. A row here is not a claim about main.
- Whether a "test exists, not run here" row passes today. The file existing is not a run.
- Anything about real hardware: no phone, no board, no browser has run this code in any lane whose
  evidence reached this document.
- Anything about the zig stages. A wasm or llvm green is a statement about Ruu's output, on the
  assumption that the assembler and linker did their part.
- Anything about shaped Arabic on real hardware, or about the Arabic Extended-A range on any device.
  The shipped face has no Extended-A glyphs at all, and the wide asset that does is not the font any
  app ships.
- Anything about physics cost on a phone, or on the native tiers: every wall-clock number in the
  physics rows is the js backend on an x86_64 host.

## Keeping it honest

Two rules, both learned the expensive way. A row that cannot name its evidence says untested, and the
tree hash goes beside the row rather than in a header nobody re-reads. When a row changes, the change
is a measurement, and the measurement is a run that a reader could repeat from the file and command
in the evidence column.
