# Continuous integration

Three workflows live in `.github/workflows/`.

| workflow | runner | what it proves |
| --- | --- | --- |
| `ci.yml` | ubuntu, node 20 and 22 | the test suite, the conformance suite, and that the packed tarball installs and runs from a throwaway prefix |
| `release.yml` | ubuntu | tag `v*`: the same checks, then the tarball and its sha256 attached to the release. Nothing goes to the npm registry (`package.json` is private) |
| `android-emulator.yml`, `android-emulator-arm64.yml` | ubuntu (x86_64 image), macOS (arm64 image) | the two demo APKs build from source and run in an emulator, with screenshots and logcat uploaded as the `android-emulator-shots` artifact |

`ci.yml` and `release.yml` install zig 0.17.1, because the llvm backend drives the clang inside
a zig distribution.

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
( cd stb && sh build.sh "$RUU_ZIG" aarch64-linux-android libstb-android.a )
```

Each `build.sh` expects its own directory as the working directory and takes the compiler from
`RUU_ZIG`.
