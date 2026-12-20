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

Built on 2026-12-20 from this branch (cut from main 9ef2bfdf), zig 0.17.1:

| artifact | sha256 | size |
|---|---|---|
| `dev.ruu.tally-debug.apk` | `b0e72366f4bf226d91da44acfd72a694fb919709460738256181cd67dbf5d188` | 2.0 MB |
| `dev.ruu.tally-release.apk` | `9a031b3942c9d945373134794c9b0babc5e450898980e9b6a24c76271f37a57f` | 2.0 MB |
| `dev.ruu.tally-release.aab` | `13ecd28b73f4e3359ec7a41acea10e5e83c5bc873e9b21475723cfb232190483` | 2.0 MB |

**Built, not run.** None of the three has been installed on a phone or an emulator: this machine
has no `/dev/kvm`, no Android SDK, no adb and no arm64 device. So nothing here says the app works
on Android - it says the app builds, and what the build contains.

What was checked statically:

- `sh tools/apk-verify.sh dev.ruu.tally-release.apk` - zipalign verified, signature verified [v2],
  `Subject: CN=Mohamed Ashraf`, RSA 2048, 0 errors.
- The release APK holds `AndroidManifest.xml`, `classes.dex`, `resources.arsc`, the launcher icon
  and `lib/arm64-v8a/libprogram.so` (893,928 bytes) plus `lib/x86_64/libprogram.so` (913,056 bytes).
- The AAB holds `base/manifest/AndroidManifest.xml`, `base/dex/classes.dex`, `base/resources.pb`,
  the icon and `base/lib/arm64-v8a/libprogram.so`, plus the `META-INF` signature files.
- `ruu check` on the source is clean, and the module it draws with (`gfx` from `engine/gpu`) is the
  llvm implementation, which is what an APK's `libprogram.so` is.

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
