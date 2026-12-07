# Ruu Habits - a real Android app in Ruu

Three habits, a tap to count one, a long press to undo it, a reset button, and the
counts survive the app being closed. It draws its own UI on a software canvas,
presents it on the Android surface, reads touches, and persists a small JSON file
in the app's own files directory. No Java is written by the app: the APK is one
`libprogram.so` plus the repository's dex wrapper.

## Build

From the repository root (needs zig; see docs/BACKENDS.md):

```
export RUU_ZIG=$PWD/zig/zig

node bin/ruu.js build android apps/android-habits/main.ruu \
  --type=debug-apk --out=/tmp/apk

node bin/ruu.js build android apps/android-habits/main.ruu \
  --type=release-apk --out=/tmp/apk \
  --keystore=/home/sandbox/keys/ruu-apps.json --key-alias=release

node bin/ruu.js build android apps/android-habits/main.ruu \
  --type=release-aab --out=/tmp/apk \
  --keystore=/home/sandbox/keys/ruu-apps.json --key-alias=release
```

The signing key is a JSON keystore made with `ruu keygen --out=/home/sandbox/keys/ruu-apps.json
--alias=release --cn="Mohamed Ashraf"` (RSA 2048, cert sha256
`735bf4384d8be74f38b5a16262aee762523a620453aae4bd11af7c9a04ba3413`). It is the app's
identity: every later build must use the same file or the phone refuses the update.
The debug APK is signed with the default `~/.ruu/keystore/debug.json` key
(`593665a66ad8fcc943ad2bedb69f9876bde6cad12076f2d8189847048260dbf6`).

## What was built, and what was verified

| Artifact | Size | Verified |
|---|---|---|
| `dev.ruu.habits-debug.apk` | 1,921,028 B | `tools/apk-verify.sh` → signature verified, zipalign verified; manifest: package `dev.ruu.habits`, versionCode 1, debuggable **true**, activity `dev.ruu.app0.MainActivity` |
| `dev.ruu.habits-release.apk` | 1,921,038 B | `tools/apk-verify.sh` → signature verified, zipalign verified; manifest: debuggable **false**, same package and activity, arm64-v8a + x86_64 `.so` |
| `dev.ruu.habits-release.aab` | 1,916,217 B | `bundletool validate` (Google's own reader, 1.17.2) → `Feature module: base`, `dex/classes.dex`, `lib/arm64-v8a/libprogram.so`, `lib/x86_64/libprogram.so` |

sha256: debug `41546d7daeb5bdaea1c6d49e6c5d1b52d1db85435535482ac86e430b2dd629f3`,
release apk `b66ed4d3bab0e4cb6a041bf08924844c5a978710f312f27f96fe92a6418c4064`,
aab `6e49de5535b60f46b790f9d8e25ee9a635d38ba6d2b67a0c0baf7ea4b4ab5a74`.

**Install and run are NOT verified.** This machine has no `adb` and no arm64 phone,
so nothing here says the app opens, draws, counts a tap or keeps its file on a
device. What is verified is that the three artifacts build, are correctly signed,
carry the right package and version, are not debuggable in the release build, and
that the bundle is well formed to Google's own validator. The device half of the
cycle needs a phone and `adb install` of the debug APK, then a tap on a card.

## What it is made of

| Piece | How |
|---|---|
| Drawing | `gfx` canvas 360x780 logical (presented at 3x), rounded cards, the built-in 5x7 bitmap font, no shaping needed |
| Presenting | `ruu_gfx_blit(0,0)` + `ruu_gfx_swap()`, both inside `unsafe`, 30 fps |
| Input | `touch::poll()`, `touch::is_tap(e, 24)`, long-press events, device pixels divided by 3 to logical |
| State | a 30-line `App` struct, three `Habit` rows, counts, a toast with an expiry |
| Persistence | `fs` read/write of `habits.json` in `$GFX_DIR`, with a stored day so a new day starts at zero |
| Config | `ruu.json` beside `main.ruu`: package, versionCode, orientation, `modules: ["../../engine/gpu"]` for the Android `gfx` |

## What Ruu was missing, and what was done about it

1. **`ruu.json` cannot carry an app label.** The one field a launcher shows is the
   app name, and the manifest's `application label` came out as the package name
   (`habits`). Setting `"name": "Ruu Habits"` is refused: `"name" must be a package
   name (letters, digits and _, starting with a letter or _)`, and a `"label"` field
   is `unknown field "label" in ruu.json (known: name, package, version, ...)`. There
   is no documented way to set the launcher label, so the app is labelled `habits`.
   That is a real gap for anyone shipping an app to a phone.

2. **The Android `gfx` module only exists per backend.** `import gfx;` resolves to
   `gfx.llvm.ruu` under `engine/gpu` only when `ruu.json` lists
   `"modules": ["../../engine/gpu"]`, and then `ruu check main.ruu` (which resolves
   as `interpreted`) fails with E0401 because there is no `gfx.ruu` for the
   interpreter. So the app cannot be type-checked or unit-tested on the host through
   the normal path; the only check is the Android build itself.

3. **`gfx::new_canvas` takes `int32`** while `gfx::draw_text` and the extern
   `ruu_gfx_*` calls take `int64`, so every size crosses the boundary with an
   explicit `as` cast and a wrong one is a type error at the call site (clear, but
   the mix is a trap for a first app).

4. **No UI framework is in the language for a plain app.** `kit` exists but needs
   `gfx.ruu` and `comp.ruu` beside the app plus `kitdraw`/`kittext`/`kittext_gpu`
   wiring; a first app draws rects and text by hand. That is a documentation and
   packaging gap more than a language one, but it is what a person hits.

5. **The wrapper's activity is `dev.ruu.app0.MainActivity`** for every app, so two
   Ruu apps on one phone share a component name and only the package distinguishes
   them. Fine, but it means `adb shell am start -n <pkg>/dev.ruu.app0.MainActivity`
   is the launch incantation for every Ruu app.
