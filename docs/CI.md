# Continuous integration

Seven workflows live in `.github/workflows/`.

| workflow | runner | what it proves |
| --- | --- | --- |
| `ci.yml` | ubuntu | on a push: the smoke suite (`tests/smoke.txt`, every suite that finishes in about 20 seconds or less) and the packed tarball installing and running from a throwaway prefix. On `workflow_dispatch` or the nightly schedule: the full suite on node 20 and 22, plus the conformance suite |
| `release.yml` | ubuntu | tag `v*`: the same checks, then the tarball and its sha256 attached to the release. Nothing goes to the npm registry (`package.json` is private) |
| `android-emulator.yml`, `android-emulator-arm64.yml` | ubuntu (x86_64 image), macOS (arm64 image) | the two demo APKs build from source and run in an emulator, with screenshots and logcat uploaded as the `android-emulator-shots` artifact |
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

## Rules a check has to obey

Both of these came out of run
[47645804063](https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang/actions/runs/47645804063) - the Ruu
push job - and both are cheap to state and expensive to learn:

**A check must fail when the thing it checks is absent.** That run's AVD step ran `avdmanager
create avd`, printed no "AVD created" line and no error, and reported success, because nothing in
it looked at the result. The emulator then exited with `Unknown AVD name [emu]` and the boot loop
spent twenty minutes polling for a device that could never appear. Every step that creates,
downloads or extracts something now ends by using it: the emulator is asked `-list-avds` for its
AVD, an installed toolchain is asked its version, a downloaded archive is hashed or unpacked and
listed. `avdmanager list avd` is not a check: it prints what it finds and exits 0 either way.

**A bound must be in the unit it claims.** The same job's boot loop counted 300 iterations and
called that "20 minutes". Each iteration was a `timeout 10 adb` call plus a four second sleep, so
the real bound was up to seventy minutes, and the job's own 45-minute timeout would have killed it
before the `if: always()` evidence upload ran. Bounds are written in seconds of wall clock
(`$SECONDS`), the job timeout sits above the loop bound so the upload always runs, and any loop
that waits on a process also checks that the process is still alive.

**A gate must be shown green on a real tree before its red means anything.** The inverse of a
vacuous green, and just as bad. `.github/ci/masrofy-bench.sh` grepped for `blurprobe summary
fixtures=... controls=1 mismatch=0` while `examples/masrofy/blurprobe.ruu` printed
`blurprobe old_ms=... differing=0` and never that line, so the blur gate could only ever report red,
and for four runs (48710252372, 48712539724, 48715253899, 48717852645) red there looked like a
failure rather than a broken check. A gate now runs the unbroken path first and shows it green in
the same job, then shows its control going red, and the probe itself exits non-zero when it
disagrees with its own comparison instead of printing a FAIL line and returning 0.

**A job red on two consecutive runs is triaged before any other work, or muted in writing with the
date and the reason.** A permanently red check is indistinguishable from a disabled one, except
that it also destroys the signal for every other job in the same workflow. Muting is a line in the
job that says the gate did not run and why, so silence can never be read as health.

`tools/ci/gate-shape-audit.py` finds candidates for the third rule: it reads the CI scripts and
workflows for a grep that asserts a line is present, and flags any whose literal text nothing in
the tree prints. Its hits are for a human - a line printed by a running app, by the Android wrapper
or by `/proc` is printed by something it does not execute - so a clean run shortens the list, it
does not finish it. A tool that finds nothing is the easiest thing in the world to trust too much,
and this one only reads greps it can parse: it cannot see a check written in a heredoc, one whose
literal is assembled at runtime, or a gate that is wrong in the other direction. `--self-test`
shows it flagging a ghost line and passing a real one, which is the least it owes before anyone
reads a clean run as an answer.

`tools/ci-audit.sh` finds candidates for the first rule: it flags a step that downloads, extracts,
installs, creates an AVD or backgrounds a process when nothing later in that step looks at the
result. It is a crude pattern match whose hits must be read by hand, and it is in the tree so the
sweep does not have to be repeated from scratch next time. A clean run from it is not evidence that
a step verifies what it creates: it does not read shell, it counts a check written in a comment, and
it cannot see a verification that lives in a later step. The evidence is the step failing when the
thing is absent.

## What "emulator-confirmed" means

The emulator workflows are the only automated check that an APK starts and draws. They are
**emulator-confirmed, never device-confirmed**: an emulator with SwiftShader is not a phone,
its GPU behaviour and its timing differ, and a screenshot from it says nothing about a real
device. Treat a green emulator run as "the APK installs, starts and draws something", and a
device check as the separate, stronger claim.

The APK the Android backend produces is `arm64-v8a` only. On an x86_64 system image the
install either works through ARM translation or fails with `INSTALL_FAILED_NO_MATCHING_ABIS`;
`shots/abilist.txt` and `shots/install.txt` say which happened. The arm64 workflow runs a
native arm64 image on a macOS runner and does not depend on that translation.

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
