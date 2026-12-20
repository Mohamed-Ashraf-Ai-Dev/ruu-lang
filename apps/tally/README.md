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
| `dev.ruu.tally-debug.apk` | `3fdda1977b111f74eba31ad2796fdf96fab5e13ea84f8f7df7a2a2f007c54ee3` | 1.9 MB |
| `dev.ruu.tally-release.apk` | `562c9b7de6dea98cf14ba401301d22943e38c1bed62338a0d70dae982a27c921` | 1.9 MB |
| `dev.ruu.tally-release.aab` | `ec84381e31b285c0a58379a3f51f753f1f445bf7f7f883fb3979c7a9bf12489c` | 1.9 MB |

**Built, not run.** None of the three has been installed on a phone or an emulator: this machine
has no `/dev/kvm`, no Android SDK, no adb and no arm64 device. So nothing here says the app works
on Android - it says the app builds, and what the build contains.

What was checked statically:

- `sh tools/apk-verify.sh dev.ruu.tally-release.apk` - zipalign verified, signature verified [v2],
  `Subject: CN=Mohamed Ashraf`, RSA 2048, 0 errors.
- The release APK holds `AndroidManifest.xml`, `classes.dex`, `resources.arsc`, the launcher icon
  and `lib/arm64-v8a/libprogram.so` (832,752 bytes) plus `lib/x86_64/libprogram.so` (849,048 bytes).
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
