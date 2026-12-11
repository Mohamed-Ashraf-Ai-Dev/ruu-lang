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

## Three rules a check has to obey

The first two came out of run
[47645804063](https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang/actions/runs/47645804063) - the Ruu
push job - and the third out of a shift fixture in the independent lane. All three are cheap to
state and expensive to learn:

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

**A mutation must change behaviour before a green counts against the test.** Breaking the thing a
check checks is how you prove the check can fail, but only if the break changes what the program
does. On 11 Dec 2026, proving `tests/shift_width.test.js` can red, a mutation removed the
negative-bound check at `compiler/backend/runtime.js:285` and left the BigInt check at line 319 in
place. It changed nothing: the four tests stayed green, and the green was a statement about the
mutation, not about the fixture. The same mutation against both checks reds the fixture at once.
Line 285 is not the path those types take. So: apply the mutation, confirm the behaviour actually
changed with a direct run of the program rather than with the test, and only then read a green as a
gap. A mutation that compiles to the same behaviour is the cheapest way to fool yourself, because it
looks exactly like a test that cannot fail.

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

## The leak gate

`leak gate` is the job that turns a leak into a red without anyone running the tool by hand. Until
it existed, every leak number in this tree came from one person running `tools/leak-check.mjs` in
one lane.

There are two jobs, and only the `[nightly]` one is a verdict:

| job | when | invocation | verdict |
| --- | --- | --- | --- |
| `leak gate` | every pull request, push, nightly and dispatch | `--backend=llvm --n=100000` | gating |
| `leak gate [nightly]` | nightly and dispatch | `--backend=llvm --n=1000000` | gating, the verdict |
| `leak gate [nightly]` | nightly and dispatch | `--backend=js --n=1000000`, `--backend=wasm --n=1000000` | NOT GATED, information only |

They are two jobs rather than two steps in one so that the checks list on a commit says which one
ran: a single job named `leak gate` that runs 100,000 on a pull request and 1,000,000 at night shows
the same green whether or not the verdict ever ran. The `[nightly]` suffix is the form the other
nightly-only jobs carry.

Only the llvm rows are the program's own allocator. The js and wasm rows are node's peak RSS, an
upper bound the tool never passes or fails, so they are printed under a heading that says they are
not gated. A row that cannot go red is not evidence, and the same row inside a green gate would read
as proof of something it never tested.

The loop length is not a speed knob. The tool measures `peak(2n) - peak(n)` over `n`, so the noise
it subtracts is an absolute amount set by page granularity: at n=1000 that reads as tens of bytes an
iteration and five of the shapes are over the bar on a clean tree. n=1000 is also slower than
n=100000, because the time is in building the llvm program rather than in the loop. A larger n only
shrinks the noise per iteration, which is why the nightly leg uses 1000000 with the same 8
B/iteration bar.

**The interpreter is deliberately not covered, and that is a gap rather than an absence.** Its row
is peak RSS of node, which the tool never passes or fails, so it is a row that cannot go red; at
n=1000000 it also did not finish inside 100 s here. RSS cannot separate a leak from a working set,
and there is no allocation counter on that path. Covering it is a question about what that path can
measure, not about what count makes it finish, and the count was not lowered to fit it.

`tools/leak-gate.mjs` is what makes the job a gate rather than a tool that can fail. On main today
`tools/leak-check.mjs` exits 0 when a shape could not build or run - it prints `SKIPPED` and counts
only rows with no error - so the exit code alone would call that run a pass. The reader refuses:

- a non-zero exit from the tool, including exit 2, a reader that could not answer;
- any row printed as `SKIPPED`;
- a shape list that is not the tool's own table, once each, with the table's expectation for each
  row, on the backend the run asked for;
- a per-iteration figure over the 8 B/iteration bar, read from the log rather than inferred from the
  exit code;
- a log whose `n` or `threshold` is not the one the run asked for.

Each of those five has been exercised against a broken input: a `SKIPPED` row, a missing shape, a
shape at 50.0 B/iteration, a log at n=1000, a log with threshold 64, and stub tools exiting 2,
exiting 1, and exiting 0 with no rows at all.

The job needs node, zig and python3. It does not need the vendored C archives or the font shim,
because `examples/leak/leakcheck.ruu` links neither.

Neither job is on the required-status-check list. `leak gate` runs on every pull request, so a leak
is red on the PR that introduced it, but a red there does not by itself block a merge until that
list is changed. `leak gate [nightly]` runs only on the schedule and on a dispatch, so a green push
says nothing about it - the same gap the other `[nightly]` jobs have.
