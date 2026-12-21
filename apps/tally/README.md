# tally

A counter you keep in your pocket: tap the right panel to add one, the left panel to take one back,
the corner button to reset. The count is written to the app's own file, so closing the app does not
lose it.

This is the Android application of the set. Ruu draws every pixel into the surface, the wrapper
forwards touches, and `fs::` persists the count inside the app's private directory.

```sh
node bin/ruu.js build android apps/tally/main.ruu --out=out                       # debug APK
node bin/ruu.js build android apps/tally/main.ruu --type=release-apk --out=rel     # release APK
node bin/ruu.js build android apps/tally/main.ruu --type=release-aab --out=aab     # AAB for Play
```

`apps/tally/ruu.json` carries the package (`dev.ruu.tally`), the icon, the orientation and the
module root (`engine/gpu`, where `gfx` lives). No Gradle, no Android SDK, no aapt, no d8: node and
zig only, and the APK's manifest, resources, dex wrapper and v2 signature are written in the tree.

## The artifacts, and what was done to them

Built on 2026-12-20 from this branch rebased onto main `0f8ad12b`, zig 0.17.1:

| artifact | sha256 | size |
|---|---|---|
| `dev.ruu.tally-debug.apk` | `38d4c28cfcef15be2eb957bfb20ea33b7e51f9da03a999dd20a04a9ca1ccf53e` | 2.1 MB |
| `dev.ruu.tally-release.apk` | `4e039e6b64a3dd9fa5cde2b06f02e7c3d4b73341f1fff908c87d807bdbbef0a7` | 2.1 MB |
| `dev.ruu.tally-release.aab` | `5104db12e4b531c93f3b7e41976db87e1a638546db6ea2aa9b7b8445cc516372` | 2.1 MB |

**Built, not run.** None of the three has been installed on a phone or an emulator: this machine
has no `/dev/kvm`, no Android SDK, no adb and no arm64 device. So nothing here says the app works
on Android - it says the app builds, and what the build contains.

What was checked statically:

- `sh tools/apk-verify.sh dev.ruu.tally-release.apk` - zipalign verified, signature verified [v2],
  `Subject: CN=Mohamed Ashraf`, RSA 2048, 0 errors.
- The release APK holds `AndroidManifest.xml`, `classes.dex`, `resources.arsc`, the launcher icon
  and `lib/arm64-v8a/libprogram.so` (1,205,488 bytes) plus `lib/x86_64/libprogram.so` (1,213,112 bytes).
- The AAB holds `base/manifest/AndroidManifest.xml`, `base/dex/classes.dex`, `base/resources.pb`,
  the icon and `base/lib/arm64-v8a/libprogram.so`, plus the `META-INF` signature files.
- `ruu check` on the source is clean, and the module it draws with (`gfx` from `engine/gpu`) is the
  llvm implementation, which is what an APK's `libprogram.so` is.

## Text is a real face

The app draws its strings with `font::draw` over IBM Plex Sans, shipped as base64 in
`font_plex.ruu` (copied from `examples/apkraf/`), parsed by Ruu's own TrueType reader and shaped by
Ruu's own shaper. It is not the 5x7 bitmap fallback.

`font::draw` falls back to the bitmap **silently** when the face is not loaded
(`compiler/stdruu/font.ruu:245`), so calling it is not evidence that real text was drawn.
`face-check.ruu` is the check that the shipped bytes are a face:

```sh
node bin/ruu.js build apps/tally/face-check.ruu --backend=llvm --module-root=engine/gpu --out=out
out/program
# font bytes 11940 / loaded true / measure with the face 292, with no face 531
# picture with the face 766689642, with no face 826257800
# ok: the shipped face is a real face and draws differently from the fallback
```

Run 2026-12-20 at main `0f8ad12b`: PASS.

## The failure mode

The first thing that would have to be true for this app to be real is the thing nothing here
checked: that the surface it blits into is the one the phone shows, and that a touch arrives with
the coordinates the app hit-tests. A wrong surface offset or a wrong touch scale would leave a
built, signed, correctly packaged APK whose buttons do nothing - which is exactly the failure a
build cannot see, and why "built, not run" is the whole claim.

## Limits, stated

- No text field, no list, no scrolling: three touch targets and a number.
- The count is one file, `tally.txt`, in the app's private directory. No export, no history, no
  undo beyond the reset.
- The layout is proportional to `screen::area()` and was never seen on a real screen: the panel
  heights and the digit scale were chosen against 1080x2400, the size the emulator would report.
- The release keystore was generated here for the build (`CN=Mohamed Ashraf`, cert sha256
  `66d0b9b8…`); it is not a key anyone should publish with.
