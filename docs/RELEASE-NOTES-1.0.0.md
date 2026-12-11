# Ruu 1.0.0 release notes

> **Note, 10 December 2026.** The figures below were produced with the hand-run path this file
> describes: `LD_PRELOAD` the shim, run the program, read the `LIVE` line. That path cannot tell
> whether the program reached its own end, so a fixture that trapped at startup reads as a flat pair
> and looks like a clean shape - it has already produced one false zero. The current invocation is
> `tools/leak/measure.mjs`, documented in `tools/leak/README.md`; it withholds the number unless the
> program exited 0, the counter printed a total, and the program echoed the work it was given. Nothing
> below has been rewritten: these are the measurements as they were made.

> Which figure that was is not known. The hand-run path recorded no exit status, so a zero in the
> tables below cannot be told apart from a fixture that trapped before it ran: every 0.00 in these
> files is unverified until it is re-measured with `tools/leak/measure.mjs`. Where a figure has been
> re-measured and the correct value is known, the correction names it; where it has not, this note
> says so rather than guessing.

This file states what this release is and what it does not do. The bar it is
written against is that the release has to be ready: not broken, and not missing something a reader
would assume. A note that hides a limit fails that bar worse than the limit does, so the limits come
first and each one says how it was measured.

`docs/STABILITY.md` is the long version of the same idea, split into stable, experimental and
missing. These notes are the short version, with the numbers that moved today.

## What is in it

The language, the checker, the ownership and borrow rules, four backends (`interpreted`, `js`,
`llvm`, `wasm`) that agree byte for byte on the conformance suite, the standard library, packages
with `ruu.lock` (`ruu add`, `lock`, `verify`, `tree`, `cache`), the capability allow-list, sites and
the `ui`/`web` libraries, and the language server (`ruu lsp`, `compiler/lsp/server.js`).

On Android: the platform surface in `compiler/stdruu/channel.ruu`, which is 98 public functions at
this head (counted with `grep -c '^pub fn ' compiler/stdruu/channel.ruu`) over one `channel::call`
path; and the reflection bridge in `compiler/stdruu/androidapi.ruu`, which reaches a public Android
class, method or field by name, batched, in-process through JNI with the file channel as the
fallback, with a handle table capped at 128 and callbacks through a 4096-event ring buffer.

**The reflection bridge is host-verified only.** It has a desktop-JVM suite
(`tests/bridge_jvm.test.js`) and a host-build suite (`tests/bridge_host.test.js`), and no step of it
has run on ART. Nothing in this release is a claim that a reflected call works on a phone: the
permission dialog has only run against a fake host, non-SDK reflection has never been exercised on a
real ART, and the handle cap and the event buffer's drop path have never been approached under a
real app's churn. `docs/ANDROID_PLATFORM.md` lists exactly what is unproven.

## Limits, and how each was measured

### Memory: the kitweb page still leaks per redraw

**Source: `tools/leak/MEASUREMENTS.md` in this tree.** It carries the six figures with the raw
`LIVE` totals each one comes from, the arithmetic written out, the commands that reproduce them from
a clean checkout, the branch and sha they were measured on, and the two settings a total is wrong
without: `MALLOC_PERTURB_=165` on every run, and the site tracker's size window at its full default
(`MTRK_LO=1 MTRK_HI=100000000`), because a narrowed window reported 61 blocks per redraw for a leak
the live tracker measured at 175 and then agreed with itself.

Measured on the real kitweb page, not on a synthetic loop: **63.00 B and 22.00 blocks per redraw**,
split three ways - **36 B on a function return, 24 B an empty `Vec` header, 3 B a string buffer
replaced by `append`**.

The Arabic page is quoted separately and must not be merged into that figure: **1,087.00 B and
32.00 blocks per redraw when the page is hoisted, 2,098,319.00 B and 35.00 blocks as drawn**. The
2 MiB there is an ownership-proof defect, not a canvas bug, so adding it to the Latin page's 63 B
would produce a number that describes nothing.

How it is measured: `tools/leak` (two `LD_PRELOAD` shims, `mtrack_live.so` for live blocks and
bytes and `mtrack_site.so` for the allocation site). A per-redraw figure is
`(live at N frames - live at M frames) / (N - M)` on the same binary and the same build mode; debug
and release are not comparable. A flat per-redraw figure is not a zero claim: a program can show
0 blocks per redraw while still holding every block it ever allocated, which is why this section
quotes the live totals as well.

What is fixed and what is not: the ten allocation shapes the leak check covers are freed on both
native and wasm, measured at 0 B per iteration, against a gate that fails a freed shape above 8 B per
iteration. The page is not zero. A `Vec` passed to a callback or a method that the freeing rule does
not cover still leaks, and so do the web page's own wasm allocations (`docs/STABILITY.md`, "Native and
wasm free every allocation shape the leak check measures").

### Memory: a struct literal returned from a function keeps its fields

When a function returns a struct literal whose field value is built inside that function rather than
written at the return site, that field is never freed. The string case is the worst of the three,
because the branch that would free it does not exist at all, so even a literal string in a returned
struct literal keeps its block.

Measured per call on four fixtures, with a scalar-only control that is flat: a string field costs
2.00 blocks and 48.00 B per iteration, a nested struct field 6.00 blocks and 80.00 B, and a `Vec`
field costs 2.00 blocks and the field's whole buffer plus 24 bytes - 2,097,176.00 B for the 360x640
canvas, because its buffer is 2 MiB.

This is not a defect that only bites someone writing their own code: 21 places in the tree return a
struct literal with a string field from inside the function. 16 of them are in `compiler/stdruu` -
the kit, scene, touch, ui and web modules - 3 are in the examples, and 2 are in the test tree. Which
of those runs per frame has not been measured, so no per-frame figure is claimed here; the per-call
cost and the count of sites are the two numbers that exist.

This is not fixed in this release. The fix is a compiler change and it comes after it.

### The device proof is functional, not visual

On a device, a capability is proven by a channel answer, a `dumpsys` line, or bytes in a file the
program wrote. The only assertion made about a screenshot is that it differs from the previous one
and that the stage recorded its own verdict before the picture was taken. A frame counter says
frames were presented; it does not say the right thing was in them, and a screenshot identical to
the one before it is evidence of nothing.

The harness refuses to measure rather than guess: if an ANR dialog is on screen, or the emulator is
not producing frames, the job exits with code 3 and reports an invalid run. Exit 3 is not a pass and
not a product failure; exit 1 is a failure.

### Physics: a fast spinning body tunnels a thin wall

A 3.0 x 0.2 bar spinning at 40 rad/s at 60 u/s passes through a 0.1 thick static wall. The same bar
without spin is stopped dead at 1.405, and with spin at 40 u/s it is stopped at 2.855; a 1.0 thick
wall stops it at 2.405. `tests/game/physics_spin_tunnel.ruu` records this as a defect with its
controls and a per-step trace, and the js and wasm backends agree on every line to the last digit.
It is the ordinary discrete-collision limit - travel per substep against the wall thickness - and
not the substep count, which the fixture also measures: forcing a minimum substep count still
tunnels at 2 and stops at 4.

### The device evidence is x86_64 emulator only

Every device claim in this release comes from an API 30 x86_64 emulator in CI, except where
`docs/ANDROID_PLATFORM.md` says the project owner confirmed a call on a realme RMX5070 on Android 16
(API 36). GL correctness transfers from the emulator's software renderer; GL timing does not, and
nothing here is a performance claim about a phone.

### Arabic: two deliberate divergences from the reference

Against a HarfBuzz reference run over a real fallback chain, three cases agree on faces, glyph ids
and advances, and two do not, on purpose:

- `digit-between`: the reference picks faces `[1,0,0]`, this implementation picks `[1,1,0]`. A digit
  is a neutral, so it inherits the run's face instead of jumping to the CJK face that also has it. A
  number inside Arabic text should keep the Arabic font's digits.
- `mark-before-han`: same faces, different glyph order. The reference lists HarfBuzz's visual
  left-to-right output (mark first, zero advance); this implementation itemizes in logical order
  before bidi reordering. The per-glyph advances agree.

`tests/fallback_cases.test.js` holds both, with the reasons in the file.

### Other known defects

These are real and are listed rather than implied; `docs/STABILITY.md` carries the detail.

- An `invariant` is checked only when the value is used. A binding the optimizer drops takes its
  construction check with it, and `ruu check` accepts both forms.
- No memory cap on a growing `Vec`: a program that appends without end uses memory until the
  operating system stops it.
- A `--net-allow` name is checked; the address it resolves to is not, so an allowed name that
  resolves to a private address goes there.
- `net::http_get` and `net::http_post` are the network surface; `http::`, `tcp::`, `udp::` and
  `dns::` are reserved, and the browser page has no sockets.
- No debugger, no package registry, no editor extension beyond the language server, no incremental
  compilation.
- macOS and Windows artifacts have never been run here; the Android targets run on an emulator and,
  for the calls listed in `docs/ANDROID_PLATFORM.md`, on one real phone.
- No external security review. The capability system is a static allow-list, not a sandbox, and the
  cryptography makes no constant-time claim.
- Known gaps in the wasm ui runtime: linear memory grows about 45 KB per caught trap, a chart leaves
  one idle `ResizeObserver` per visit, GL context ids are never reused, and a round of three lab page
  navigations costs about 26 KB of wasm heap.
- Prerendered dynamic routes carry no data: a listed path writes a page with the route title and a
  loading placeholder, not the real content.

## What is proven where

| Level | What it covers |
|---|---|
| Host, x86_64 Linux | the whole test suite, the conformance suite, `npm pack` and install, the leak instruments, headless Chrome for the site and ui tests |
| API 30 x86_64 emulator, CI | install, launch, the `channel` calls the emulator run exercises, the gesture path (a finger-down reaching the program's own poll), the lifecycle (cold link, rotation, in-app lock, back, exit), and the ANR and frame gates that make those answers meaningful |
| realme RMX5070, Android 16 (API 36) | reported by the project owner, not run by CI: networking over http and https, the text-input widget, the three-button menu, SQLite |
| Nothing | any macOS or Windows runtime behaviour, any WebKit browser, any real GPU, any physical rotation, a two-finger gesture (the emulator cannot inject two pointers) |

One stage on the emulator is labelled unproven rather than passed: `gps`. Neither the runtime's nor
the bridge's `gps` got a location fix on that run, so nothing here claims a device `gps` answer, and
the row above counts the calls that answered, not the calls that exist.

One workflow was red at the tag and is not a product defect: PhysLab APK run 47735242098 failed
"Physics tests (interpreter)" with "FAIL test_balls_stay_inside_the_box 1852:18: [timeout] test
execution limit exceeded" (5 passed, 1 failed) because that test costs 100M-150M interpreted steps at
600 frames and the workflow allowed 100M. The same command passes in about 11 s at 150M steps and
above, the 120 s wall timeout never fired, and the budget is 300M on main as of 4686a9bf; the tag
itself was not moved, so that run stays red at 4d199437.

## Re-running the gates

    npm test                  # the suite: tests/*.test.js
    node conformance/run.js   # every conformance program through every backend
    npm pack                  # install the tarball into a throwaway prefix and smoke test it
    tools/ci-device-run.sh    # the device job, once an emulator is up (what the workflow calls)

The leak figures above come from `tools/leak`; `tools/leak/README.md` says what each shim can and
cannot see, including the two settings without which a site total is wrong.

`tests/leak_zero.test.js` (three tests) and `tests/wasm_leak.test.js` (one test) skip silently when
`RUU_ZIG` is not set, so a hand reproduction without it shows four skips and a green file that
measured nothing. CI sets `RUU_ZIG` on the `test` job's two test steps, "Test (wasm suites, serial
lane)" and "Test (everything else)".
