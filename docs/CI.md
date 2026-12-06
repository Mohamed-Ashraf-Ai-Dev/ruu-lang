# Continuous integration

Seven workflows live in `.github/workflows/`.

| workflow | runner | what it proves |
| --- | --- | --- |
| `ci.yml` | ubuntu | on a push: the smoke suite (`tests/smoke.txt`, every suite that finishes in about 20 seconds or less) and the packed tarball installing and running from a throwaway prefix. On `workflow_dispatch` or the nightly schedule: the full suite on node 20 and 22, plus the conformance suite |
| `release.yml` | ubuntu | tag `v*`: the same checks, then the tarball and its sha256 attached to the release. Nothing goes to the npm registry (`package.json` is private) |
| `android-emulator.yml` | ubuntu (x86_64 image) | the two demo APKs build from source and run in an emulator, with screenshots and logcat uploaded as the `android-emulator-shots` artifact |
| `android-emulator-arm64.yml` | none today (see below) | nothing, in its current form: the arm64-v8a APK is built and linked by the Android jobs of `ci.yml`, but no hosted runner executes it |
| `wrapper-dex.yml` | ubuntu | rebuilds `compiler/backend/apk/wrapper/classes.dex` with `tools/build-wrapper.sh` on the battery's runner image and runs the two wrapper-dex tests against the tree |
| `physlab-apk.yml` | ubuntu | builds the `examples/physlab` APK on demand and on a push that touches it |
| `wasm-crash-bisect.yml` | ubuntu | not a gate: a two-minute instrument that builds a short list of minimal programs to wasm and reports which one dies |

`ci.yml` and `release.yml` install zig 0.17.1, because the llvm backend drives the clang inside
a zig distribution.

## Why a push runs only the smoke suite

The full suite is the honest gate, but it is slow enough that a push spends its whole life in
it, and a run nobody waits for is a run nobody reads. `tests/smoke.txt` lists every suite that
finishes in about twenty seconds or less on the reference machine - 62 of them - and covers the
parser, ownership, types, optionals, pattern matching,
the standard library's error helpers, the JS and HTML backends and the interpreter's fat-frame
cases, which is where a compiler change usually shows up first. Everything else runs on
`workflow_dispatch` and once a night.

All three workflows cancel a superseded run (`concurrency` with `cancel-in-progress`) and every
job has a `timeout-minutes`, so a hung job cannot hold a queue slot for an hour.

## Running one suite, or one test in it, by hand

`node --test tests/foo.test.js` runs a file. `--test-name-pattern=<name>` runs only the subtests
whose name matches. Two traps cost real time before anyone notices them:

- `--test-name-pattern` is a **regular expression**, not a substring. A name containing `&&` or
  `||` compiles to an empty alternative, which matches every subtest in the file, so a 0.2 s test
  reads as a multi-minute hang and the hang is the whole file running. Escape the name (`re.escape`
  in Python; `\&\&` and `\|\|` in a shell) before passing it.
- If you run slices of the suite under an outer `timeout`, the outer window has to be **longer than
  the per-slice timeout**. A slice killed by the outer window never records a result, and the next
  run starts it again: a 45 s slice inside a 105 s window is fine, a 150 s slice inside the same
  window is killed and restarted forever and the suite never advances.

Some suites are long for a reason, and sharding is better than a bigger window.
`backend-llvm.test.js` and `backend-wasm.test.js` each end with a sweep over every conformance
program, and both honour `RUU_SWEEP_SHARD="k/n"` to run one shard of it. On the reference machine
the llvm sweep is about 110 s in six shards (17-20 s each) and the wasm sweep about 650 s in
twenty-four (21-39 s each). `backend-llvm.test.js` is about 4 min 24 s in total, most of it in
`fib.ruu`'s native build and the cross-target builds, so a two-minute window reads as a hang and
is not one.

## What "emulator-confirmed" means

The emulator workflows are the only automated check that an APK starts and draws. They are
**emulator-confirmed, never device-confirmed**: an emulator with SwiftShader is not a phone,
its GPU behaviour and its timing differ, and a screenshot from it says nothing about a real
device. Treat a green emulator run as "the APK installs, starts and draws something", and a
device check as the separate, stronger claim.

The Android backend puts two ABIs in one APK: `arm64-v8a` first, then `x86_64`
(`compiler/backend/apk/build_android.js`, `ANDROID_ABIS`). An x86_64 emulator therefore installs
that same APK and runs its `x86_64` slice; the `arm64-v8a` slice in it is built and linked but
never executed in CI. The device job in run 47642560335 is the evidence for the install and the
launch: the emulator logs "Auto-selecting single ABI x86_64", the APK installs, and the app answers
on that image. Which slice runs is decided by the image, not by the APK.

**Device tests run on an x86_64 emulator in CI; the arm64-v8a slice is built and linked by CI but
not executed there, so an arm64 device run is not covered by CI.** `android-emulator-arm64.yml`
asked for a macOS runner, and this repository has never been assigned one: the two jobs that ever
requested a `macos` label were cancelled seconds after queuing with no runner name (runs
47639687042 and 47642618898). GitHub's `ubuntu-24.04-arm` runner is available here but has neither
`/dev/kvm` nor an Android SDK (probe run 47643291222, trial 47644570863), so an arm64 image there
would boot unaccelerated or not at all. The workflow stays in the tree, weekly, as the place the
proof would run if a runner existed; it is not part of the gate. What CI does cover for that slice
is the build, and only the build: in run 47642560335, on head 10648b6e, "every example compiles for
android" and "game bench debug APK from this head" both concluded success.

## Vendored C libraries

`text::` and `img::` link vendored C archives that are not committed (they are large and
target-specific). The emulator workflows build them first:

```sh
cd compiler/backend/vendor
for d in freetype harfbuzz sheenbidi text; do ( cd "$d" && sh build.sh ); done
```

stb's `aarch64-linux-android` archive is built by nothing and cannot be built with the
toolchain the workflows install: zig 0.17.1 ships no Android libc (its `lib/libc` has darwin,
freebsd, glibc, mingw, musl, netbsd, openbsd, wasi, and no android), so `stb_image_impl.c` fails
on `#include <stdlib.h>` for that target. The unit lanes build the host set only, and
`android-emulator.yml` leaves stb out on purpose because neither demo decodes an image. An Android
app that calls `img::` would need an NDK sysroot passed to `vendor/stb/build.sh` first, and until
someone does that and records it, treat `img::` as unavailable on an Android target rather than
merely unverified: there is no archive in the tree, and the compiler's on-demand build runs
`vendor/stb/build.sh` with the zig it finds, which fails for that target on the missing libc.

Each `build.sh` expects its own directory as the working directory and takes the compiler from
`RUU_ZIG`.
