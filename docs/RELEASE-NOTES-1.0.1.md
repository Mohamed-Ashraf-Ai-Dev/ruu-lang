# Ruu 1.0.1 release notes

A patch release that closes one crash. The language, the standard library, the four backends and the
command line are unchanged from 1.0.0, and no program needs a change to run on this release.

As in the 1.0.0 notes, the limits come first and each one says how it was measured.

## The crash, and how to check you have the fix

Closing the camera could kill the app. The close path freed the frame buffers while its capture
thread could still be reading them, so a close that raced a capture read freed memory that was still
in use. It now waits for that thread before it frees them.

The fix is `d43ebb1f`, an ancestor of the tree this release is cut from and not an ancestor of the
`v1.0.0` tag: 1.0.0 does not have it and every 1.0.1 tree does.

`ruu build android` produces an app with the fix because the wrapper dex in this tree was rebuilt from
this tree's Java:

- `compiler/backend/apk/wrapper/classes.dex` is sha256
  `dcbae3ae98ee27dfe9c66fbca2ff4daf9605030ff5adabcfca558faf862d0f25`, 190,800 bytes. The one beside
  `v1.0.0` is `8b61e88737363b0872245eb5c07cc961bf8bd579a05f8d81af28ff41516cc0c8`, 190,304 bytes.
- That the dex was built from this tree's Java is checked rather than asserted.
  `tools/wrapper-src-digest.mjs` digests the sources to
  `81ccbbd86b30f19e582aeb593fb78e2dbeba4a981cac87ee1ba4ffec636713a9`, the value recorded beside the
  dex in `classes.dex.java-sha256`, and `tests/apk_wrapper_dex.test.js` recomputes it in the bridge
  harness job. Beside `v1.0.0` the same file records
  `4f61ae11ff9f1e31d3ea9f27a1424823fddc0fe8831999514292f145778d300f`, so the Java under the wrapper
  changed between the two tags.

## The device proof, and what it bounds

The device job ran on this release head and was green. It runs two scripts, both of them in this
tree, and they report separately:

- `tools/device-tests-bridge.sh`: 153 assertions, 0 failed, 4 skipped, 11 unproven, 10 screenshots.
- `tools/device-tests-lifecycle.sh`: 28 passed, 0 failed, 0 skipped, 1 unproven.

The unproven lifecycle assertion is the two-finger pinch and rotate: `adb shell input` injects a
single pointer, so the `MotionEvent` never carries two. The eleven unproven bridge assertions each
name their own reason in the job log - a camera that is a test pattern, sensors that are synthetic, a
location fix this image never produced, a stage whose premise does not hold for this example - and
none of them is counted as a pass.

**The camera bound, and the branch it was measured on.** 1,220 opens and closes with zero deaths,
measured by `tools/device-tests-camera-loop.sh` on branch head `f013dd2f3`. That script is not in
this tree, so the number measures the fix on that branch and not this release tree: one run, one
x86_64 `android-34 google_apis` emulator, no ARM64 device. By the rule of three, 1,220 clean closes
cannot exclude a per-close failure rate above about 0.25 percent.

**What that green does not cover.** The extended harness on `f013dd2f3` fails five
screenshot-evidence assertions, where a picture is byte-identical to an earlier one or the screen
never changed, and one where a system overlay holds input focus. Those belong to that branch's
harness, not to this tree. This release neither carries them nor claims to have fixed them, and a
screenshot identical to the one before it is still evidence of nothing.

## Also in this tree

Not part of the crash fix, and listed because they are in the range between the two tags:

- The PhysLab interpreter test budget is 300M steps, not 100M (`4686a9bf`). The `v1.0.0` tag's
  PhysLab APK run `47735242098` was red on `FAIL test_balls_stay_inside_the_box 1852:18: [timeout]
  test execution limit exceeded`. That tag was not moved, so the run stays red at `4d199437`; this
  release's own run is green.
- The release gate itself (`8af912c63`, `f85cab862`): lanes, a skip gate, and a dispatch that
  exercises the release workflow without publishing anything. This file is the first one that gate
  requires, and it exists because the alternative is a release body assembled from commit messages.
- Two documentation commits (`26cae8698`, `779f7a64b`).

## Not in this release

Nothing from the compiler chain (the by-value aggregate and literal frees), nothing from the APK
ABI-set work, nothing from the `os` platform additions. All of those are branches; none of them is in
this tree.

## Unchanged, and still limited

The 1.0.0 notes carry the full list of limits, and they still hold with the same numbers: the kitweb
page still leaks per redraw, a struct literal returned from a function keeps its field allocations,
the device proof is functional rather than visual, the physics fixture still tunnels a thin wall under
spin, the device evidence is x86_64 emulator only, and the two Arabic divergences are deliberate.
Nothing in 1.0.1 changes any of those figures.

## What is proven where

| Level | What it covers |
|---|---|
| Host, x86_64 Linux | the whole test suite, the conformance suite, `npm pack` and install, the leak instruments |
| API 30 x86_64 emulator, CI | install, launch, the `channel` calls the emulator run exercises, the gesture path, the lifecycle, and the ANR and frame gates that make those answers meaningful |
| realme RMX5070, Android 16 (API 36) | reported by the project owner, not run by CI |
| Nothing | any macOS or Windows runtime behaviour, any WebKit browser, any real GPU, a two-finger gesture, any ARM64 device |

## Re-running the gates

    npm test                            # the suite; without RUU_ZIG the wasm and llvm parts skip
    node conformance/run.js             # every conformance program through every backend
    npm pack                            # install the tarball into a throwaway prefix and smoke it
    tools/ci-device-run.sh              # the device job, once an emulator is up
    node tools/wrapper-src-digest.mjs --check   # the Java digest beside the dex

`npm test` skipping the wasm and llvm parts without `RUU_ZIG` is not a release check: CI sets it on
the two test steps that need it, and a green file that measured nothing is the failure mode the skip
gate exists to catch.
