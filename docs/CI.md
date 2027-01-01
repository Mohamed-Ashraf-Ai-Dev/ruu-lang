# Continuous integration

Nineteen workflows live in `.github/workflows/`. The ones below carry a verdict or a report that somebody acts on.

| workflow | runner | what it proves |
| --- | --- | --- |
| `ci.yml` | ubuntu | on a push: the smoke suite (`tests/smoke.txt`, every suite that finishes in about 20 seconds or less), the site end-to-end check in headless Chrome (`tests/site_e2e.mjs`, 24 checks), and the packed tarball installing and running from a throwaway prefix. On `workflow_dispatch` or the nightly schedule: the full suite on node 22, plus the conformance suite. Every workflow pins node 22 and the test matrices are `node: [22]`: node 20 was dropped when the browser suites began needing node 22's global WebSocket. The product still supports node 20 (README has the measured sentence), but no job runs it |
| `release.yml` | ubuntu | tag `v*`: the same checks, then the tarball and its sha256 attached to the release. Nothing goes to the npm registry (`package.json` is private) |
| `android-emulator.yml` | ubuntu (x86_64 image) | the two demo APKs build from source and run in an emulator, with screenshots and logcat uploaded as the `android-emulator-shots` artifact |
| `android-emulator-arm64.yml` | macOS (arm64 image) | **never run, and no longer scheduled (29 December 2026).** The file declares `macos-14`, which this account cannot place - GitHub answers "The configuration 'macos-14-arm64-us-default' is not supported" - so every fire from 2026-12-06 to 2026-12-27 is `cancelled` with no runner and no job ever started. The weekly cron is REMOVED: a lane that is scheduled and cannot start is counted as a lane and produces a verdict about nothing. The workflow stays dispatch-only, so the day a runner of that shape exists the lane comes back with a record behind it. It is the only lane that would install the arm64-v8a artifact without ARM translation, and it has never installed anything |
| `scheduled-lane-watch.yml` | ubuntu | daily: every workflow with a `schedule:` trigger must have produced what it claims inside its own window, and no job may exceed its declared `timeout-minutes` without being killed. It names the lane, the last conclusion and the annotation (`tools/ci/lane-silence.mjs`) |
| `wrapper-dex.yml` | ubuntu | rebuilds `compiler/backend/apk/wrapper/classes.dex` with `tools/build-wrapper.sh` on the battery's runner image and runs the two wrapper-dex tests against the tree |
| `physlab-apk.yml` | ubuntu | builds the `examples/physlab` APK on demand and on a push that touches it |
| `wasm-crash-bisect.yml` | ubuntu | not a gate: a two-minute instrument that builds a short list of minimal programs to wasm and reports which one dies |

`ci.yml` and `release.yml` install zig 0.17.1, because the llvm backend drives the clang inside
a zig distribution.

### Two ways a checker in this tree describes something other than what it measured

Both were made while writing `tools/ci/lane-silence.mjs`, both were caught by its own cases, and
both are worth reading before writing the next checker here.

- Matching a job to its declared `timeout-minutes` by key prefix attributed the matrix lanes of
  `ci.yml`'s `test-lanes` job (180 minutes) to the `test` job (20 minutes), and reported fourteen
  jobs as overruns that were inside their contract. A key is not a name: the declared name is a
  template and has to be matched as one, with the more specific job winning.
- Dating a lane by its file's last edit exempted `ci.yml`, edited the day before, from a nightly
  that had produced no success since 19 December. What matters is when the schedule first existed,
  not when somebody last touched the file.

Both are the same shape as the arm64 lane the guard was written for: a record that describes
something other than the thing it is attached to.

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

ALL THREE ARE ONE SHAPE, and it is worth saying once rather than three times: a reader must be able to
say "I could not determine this", and that answer must never share an exit code with success. A
two-state reader will always collapse an unknown into one of its two states, and which one it picks is
arbitrary - a merge verdict collapsed it into CLEAN when the tool was missing, a test runner into PASS
when a file declared nothing, a CI reader into whatever the decider said before the run stopped. So
each reader gets a third state with its own exit code: `NO VERDICT` for a run that was cancelled, in
progress or skipped, `NO VERDICT` for a merge that could not be performed, `EMPTY` for a file that
declared no tests. The three rules below are that one shape arriving in three places.

The first two came out of run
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

**A check must be able to say it could not check.** The box this repository is developed on has git
2.34.1, where `merge-tree --write-tree` does not exist: it exits 128 and prints nothing. A merge
verdict written against that flag read the empty output as "zero conflicts" and reported three
branches as clean in one session without looking at any of them - the same defect as a check that
passes when its subject is absent, one level down, because here the absent thing was the tool itself.
`tools/mergecheck.sh` is what a merge verdict comes from now: a real `git merge --no-commit --no-ff`
in a throwaway worktree, with three outcomes and no fourth - `CLEAN` (exit 0, with the summary and the
file names), `CONFLICT` (exit 2, with the count and the files), and `NO VERDICT` (exit 3, when the
merge could not be performed at all). `tests/mergecheck.test.js` proves all three, the two usage
errors, and that no worktree is left behind. Any check whose instrument can be missing needs that
third outcome: an absence of output must never print the same thing as success.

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
`shots/abilist.txt` and `shots/install.txt` say which happened. The arm64 workflow would run a
native arm64 image on an Apple Silicon runner and would not depend on that translation, but it has
never started: its runner label is not supported any more (see the table above), so the translation
path is the only path the arm64-v8a artifact has ever been through in CI.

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
- a row not judged by the exact counter, where the counter could reach it, read from the log rather
  than inferred from the exit code;
- a log whose `n` or `threshold` is not the one the run asked for.

### Declared leaks

A row in `tools/leak/shapes.mjs` may say `expect: 'leak'` instead of `expect: 'freed'`. That is a
leak this tree has today, written down with the number it produces, so the gate can be green on a
tree that still leaks without pretending the leak is gone. Five rows say it today, and the number on
each row is measured, not derived.

Three rules keep that from becoming a place to hide:

- **A floor is a measurement, not a budget.** It sits just under what the shape produces so jitter
  cannot flake it. Widening a floor to make a row green is the same defect as raising the bar, and
  the review question for any change to a floor is what measurement moved.
- **A declared leak that stops leaking goes RED, not green.** The row reports `DECLARATION STALE`
  under its floor, because a leak that disappears is a semantic change in the compiler, not a
  cleanup. A human moves the declaration, and the reason names the commit that changed the
  behaviour. The gate never moves it, and nothing about a red here is clearable by editing a number
  to fit.
- **A declared leak says which kind it is.** `kind: 'linear'` asserts a per-iteration floor, and
  that is a claim the growth is linear in iterations: it may be measured at any n above the counter's
  capacity, because the rate does not depend on n. `kind: 'bounded'` asserts a total bytes cap at a
  named n, for a shape whose per-iteration rate falls as n grows (a one-time allocation, a structure
  that reallocates like log n). A row that does not say which kind it is can be asserted at the wrong
  n forever, and one did: `rebind-push` was measured at 100,000 and asserted at 1,000,000, where the
  counter could not count it.
- **A row is measured at an n the counter can count, and its line says which.** A row may carry its
  own `n`; the tool uses the smaller of it and the run's `--n`, and prints the live block count and
  the counter's load factor on the row. The counter counts the insertions it dropped and the probe
  chains it truncated, and a non-zero of either makes the row `NOT A MEASUREMENT` and fails the run:
  at its capacity the counter reported 0.10 blocks per iteration for a shape that produces 2.00.
- **The witness is a ratio, not a zero.** A row whose peak RSS grew by more than ten times the bytes
  the counter counted is printed in the witness line even though the counter's reading is not flat:
  two instruments disagreeing about the magnitude is the same defect as disagreeing about the
  direction. The line never fails a run.
### A rule for staging, learned twice

1. **Stage by path, never by everything.** `git add -A` stages whatever is in the working tree,
   including files a tool wrote while you were working and files that belong to another branch. Two
   pull requests here have been contaminated by it ten days apart, in different lanes: the second was
   9bd829ed, where a workflow file written for its own PR and a `leak-gate-llvm.json` from a local
   run went into a leak-gate commit with `git add -A`, and that commit started a run named
   arabic-device against a branch that has nothing to do with Arabic. Both files were removed in the
   next commit, and the run they started could only confuse the contexts on that pull request.
   Stage the paths you changed (`git add tools/leak-check.mjs tools/leak/shapes.mjs`), read
   `git status` before committing, and treat an unexpected `??` line as a question, not as something
   to sweep up.

- **Every row is judged by one instrument, and the row prints which one.** The exact counter
  (`tools/leak/mtrack_live.c`, LD_PRELOADed) is the verdict for every llvm row: a freed row must
  report the same `[blocks, bytes]` at n and 2n, a declared-leak row must be at or above its floor.
  Peak RSS is printed beside it and judges nothing. It survives as the verdict only for a row the
  counter cannot reach, which is the node-hosted rows, where it counts node's heap. A row with two
  verdicts would be a half-picture, and the gate prints the instrument on every line so that cannot
  happen quietly.

### The C shim in examples/leak/

Before this, the gate linked no C: every fixture was pure Ruu. Two of the declared-leak shapes have
to call out to C (`ruu_probe_phase`) to keep a holder alive across the push, and an `extern "C"` a
program declares has to have a definition at link time. `examples/leak/alloc_probe.c` is that
definition. It allocates nothing and keeps no state, so it cannot move a count, and the numbers the
fixtures produce are the same with and without it on the link line. The gate builds it with `cc` and
passes `--link` only for a fixture whose source declares the symbol.

Each of those five has been exercised against a broken input: a `SKIPPED` row, a missing shape, a
shape at 50.0 B/iteration, a log at n=1000, a log with threshold 64, and stub tools exiting 2,
exiting 1, and exiting 0 with no rows at all.

The job needs node, zig and python3. It does not need the vendored C archives or the font shim,
because `examples/leak/leakcheck.ruu` links neither.

Neither job is on the required-status-check list. `leak gate` runs on every pull request, so a leak
is red on the PR that introduced it, but a red there does not by itself block a merge until that
list is changed. `leak gate [nightly]` runs only on the schedule and on a dispatch, so a green push
says nothing about it - the same gap the other `[nightly]` jobs have.

## Measuring a release binary

The hosted runner has no performance counters. `perf stat -e instructions` on it prints "The cycles
event is not supported" for every event, and lowering `/proc/sys/kernel/perf_event_paranoid` from 4 to
1 does not change that: the runner exposes no PMU at all. So a job cannot report instructions retired
or IPC. What a job can report is wall clock from `run.sh`, and that is what the counters job does.

**Stripping a binary changes its code.** Three default builds of the same program are byte-identical -
615,992 bytes, `.text` `0x6707a`, 106,635 instructions, `.text` sha256
`074649453210a602158885fcbb85eab9449cf398c43f73bf5f75a2cfa42b7b45` on all three - so the toolchain is
deterministic and any difference is real. Building the same head with symbols kept moves `.text` to
`0x6716a` and 106,694 instructions: +240 bytes, +59 instructions, from the flag alone. A comparison
between a stripped binary and a debug build was therefore never a comparison of the same code, and a
number taken from one must not be attributed to the other.

`-Wl,-Map=<path>` does not work here: `zig cc` exits 1 with "error: unsupported linker arg: -Map",
so the linker's map is not available either. What does work needs no flag: the emitted object
(`program.o`) sits beside the binary, keeps its symbols, and is the object the linker consumed, so
per-function counts taken from it are counts of the measured binary.

One related trap in this workflow, fixed at the lane collector: `producer | head -20` under
`pipefail` kills the producer with SIGPIPE (exit 141) once it writes past the pipe buffer, and the
step then dies instead of printing the list it was collecting. Use `awk 'NR<=20'`, which reads to EOF.

## Two API behaviours that cost a run to learn

`-Wl,-Map=<path>` is refused by `zig cc` ("unsupported linker arg: -Map"), so the linker's map is not
available from this toolchain at all. What works needs no flag: the emitted `program.o` sits beside the
binary, keeps its symbols, and is the object the linker consumed.

The `workflow_dispatch` REST endpoint takes a **branch or tag name** as `ref`, not a commit sha: a sha
returns 422 "No ref found for: <sha>". Dispatch the branch and take the head sha from `ls-remote` in
the same command, so the sha in a report is one that was read and not one that was passed in.

## What the gate actually covers, job by job

Read out of each job's own `if:` in `.github/workflows/ci.yml` on 31 December 2026, not out of
memory: 26 jobs, and they divide into three sets that a certificate has to name. The counts are
dated on purpose - the day a job gains a `pull_request` clause they move, and a count written
without a date reads as a fact about today forever.

### Runs on every pull_request (15)

`ancestry` (the head contains current main), `changes`, `workflows` (actionlint), `std-differential`
(3 slices), `test-lanes` (6 lanes), `test` (the aggregate), `smoke`, `leak-gate`, `bridge`,
`package`, `android-tests`, `android-examples`, `game-bench-apk`, `docs-suite`, `arabic-gate`.

### Runs on a pull_request only when its paths changed (5)

| job | name in the run | runs on a pull_request when |
| --- | --- | --- |
| `kitfont-device` | kitfont device artifact (node 22) | `needs.changes.outputs.kitfont == 'true'` |
| `physlab` | physlab builds and its tests pass (node 22) | `needs.changes.outputs.physlab == 'true'` |
| `sdl3` | sdl3 archive (node 22) | `needs.changes.outputs.sdl3 == 'true'` |
| `site` | site (node 22) | `needs.changes.outputs.site == 'true'` |
| `conformance` | conformance (node 22) | `needs.changes.outputs.conformance == 'true'` |

The last two rows are new: until 30 December 2026 both lanes were reachable only by dispatch,
schedule or tag, and both were red on main for three days because nothing ran them - a stale site
test and a stale conformance oracle. A suite whose only event is one nobody fires is not a gate.
The `changes` job is fail-open on purpose: when it cannot read the changed paths it reports every
path as changed, because running a lane that did not need to run is cheaper than skipping one that
did.

### Never on a pull_request (6)

| job | runs on |
| --- | --- |
| `native` | dispatch, schedule, tag |
| `leak-gate-nightly` | dispatch, schedule, tag |
| `physlab-device` | dispatch, schedule, tag |
| `physics-bench` | dispatch, schedule, tag, or a commit message containing `[bench]` |
| `device-tests` | dispatch, a push to main, tag |
| `unowned-suite-issue` | schedule, and only when the run failed |

The fuzz suite is not in this file at all since 31 December 2026. It moved to
`.github/workflows/fuzz.yml` with the same triggers (nightly, dispatch, a release tag) and the same
45-minute cap, because GitHub records a job killed at its own `timeout-minutes` as `cancelled`, a
cancelled job marks its whole check suite cancelled, and branch protection then reads the nine
required checks as "expected" rather than satisfied. A lane that is not one of the nine could
veto every landing from inside the suite that carries them, which is what it had been doing since
16 December without anybody being able to see it.

### What that means for a certificate

A green pull_request run is evidence about 15 jobs, and about 5 more only when their paths changed.
It says nothing at all about conformance or the site suite unless the pull request touched them, and
nothing about the native lane, the fuzz suite (its own workflow since 31 December), the physics bench, the nightly leak gate, the physlab device
run or the device tests. Counting green pull requests as green trees overstates the gate by up to
eleven jobs.

A `workflow_dispatch` at the same head is the wider gate: it runs all 26. That is how the site and
conformance reds were found on 30 December, and how the device row was re-read after the double free
landed: the same head, one event wider.

So a certificate names its event, its head sha and its job set. "Green" on its own does not say
which tree was measured or how much of it.

## What a member must have before it may enter a batch

A batch certifies one tree, so a red in the batch costs a rebuild of every member in it. That makes
admission the thing to get right, not the gate.

A member may enter a batch in one of exactly two states:

1. **Green at its own head.** A run at that exact sha, at a job set at least as wide as the one the
   batch gate will apply, quoted with the run id.
2. **Named as never run, in the batch body.** The body says the member has no run of its own, that
   the batch gate is its first CI gate, and why that was accepted.

There is no third state, and `[skip ci]` is not a way to reach one of these. A commit meant to land
must not carry `[skip ci]` in its subject: it suppresses exactly the run the queue is built on, and
on 30 December it cost two rebuilds of a seven-member batch before the marker was removed.

Anything else is a member that enters with no evidence and drags the whole batch into a rebuild when
it turns out to be red. On 30 December that is what happened twice: one member was red on both
backends while its own test file passed, and another had never run at all and broke an existing test
in a different lane, which the batch gate found a cycle later.

**A member's own test file passing is not evidence that the member is safe.** Both were green on the
file they added and red on the corpus they touched. The same sentence applies to a leak-gate row, a
device assertion and a workflow step: the thing a change adds is the thing least likely to be the
thing it broke.

A batch builder should refuse a member that has no run at its head and report it, rather than
absorbing it. That guard does not exist yet; it is the next thing to write.
