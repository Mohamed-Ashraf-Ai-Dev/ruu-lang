# Android: from a clean machine to an APK

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

This page is the development path: what to install, what a project looks like, the build commands,
and the signing and permissions rules that bite. `docs/ANDROID_PLATFORM.md` is the reference for
what an app can call once it runs (`import android;`, the file bridge, sensors, keyboard, lifecycle);
this page points there instead of repeating it.

Read the evidence labels before you trust a sentence here:

| Label | Means |
|---|---|
| **verified here** | the command was run on a clean checkout of v1.0.0 and the output is quoted from that run |
| **emulator-confirmed** | the project's CI emulator run showed it; it is not a device |
| **device-confirmed** | the project owner ran it on a physical phone and reported the result |
| **unproven** | nobody has run it, and nothing here should be read as passing |

The build is **verified here**. Installing the APK and running the app are **not**: this machine has
no `adb`, no emulator image and no Android SDK, so nothing below claims an app opened on a screen.

## What you need

Node and zig. That is the whole list: the APK and AAB assembly, the v2 signature and the protobuf
manifest encoder are in this repository, so there is no Android SDK, no NDK, no Java and no Gradle
to install.

```sh
$ node bin/ruu.js backends
```

```text
interpreted  works              ready
             target: the IR, executed in this process
             Interprets the optimized IR. Covers every construct the front end accepts.
js           works              ready
             target: a standalone JavaScript program for node
             Compiles to JavaScript you can run with node, for a documented subset of the language.
llvm         works              ready
             target: a native executable for this machine, through LLVM IR and zig cc
             Compiles to LLVM IR and links a native binary with zig cc, for a documented subset of the language.
wasm         works              ready
             target: a WebAssembly module (wasm32-wasi) plus a node harness that runs it
             Compiles to WebAssembly through the llvm backend's lowering; runs on node:wasi.
```

`llvm ... ready` is the line that matters: the Android target is lowered through LLVM and linked
with `zig cc`, so `ruu build android` needs the same zig `--backend=llvm` needs. With no zig, the
build stops before it writes anything and says which backend is missing:

```text
ruu build android: backend 'llvm' is not available here: zig cc not found (set RUU_ZIG, put zig on the PATH, or see docs/BACKENDS.md for the download)
```

The commands on this page are written as `ruu ...`. They were run as `node bin/ruu.js ...` from a
checkout of the tag, which is the same CLI; `docs/INSTALL.md` covers putting `ruu` on your PATH.

## A project is a directory

Three files, and only the first two are required:

```text
myapp/
  main.ruu
  ruu.json
  icon.png      (optional; a default icon is used without it)
```

`ruu.json` sits beside the entry file and is read when you build. A flag on the command line
overrides the file.

```json
{
  "name": "hello",
  "package": "dev.ruu.hello",
  "version": "1.0.0",
  "versionCode": 1,
  "entry": "main.ruu",
  "permissions": [],
  "fullscreen": true,
  "orientation": "portrait",
  "minSdk": 24,
  "targetSdk": 35,
  "sign": "debug",
  "modules": ["../engine/gpu"]
}
```

| Key | What it does |
|---|---|
| `package` | the Android package name; also the APK's file name (`dev.ruu.hello-debug.apk`) |
| `name` | the label under the icon |
| `entry` | the program the build compiles |
| `version` / `versionCode` | `versionName` / `versionCode` in the manifest; the code must go up for every upload |
| `permissions` | written into the manifest as `<uses-permission>` |
| `minSdk` / `targetSdk` | the manifest's SDK levels |
| `orientation`, `fullscreen` | the activity's screen settings |
| `sign` | `debug` or `release`; which key the build signs with |
| `modules` | the module roots this project can import from, each **relative to the project root** |

The last row is the one that surprises people. A module root is a directory, and `import gfx;`
resolves inside it the same way the compiler resolves imports anywhere else (`docs/SPEC.md` §7).
An absolute path is refused, and the message says why:

```sh
$ ruu build android main.ruu
```

```text
ruu build android: /tmp/myapp/ruu.json: "modules": "/tmp/ruu/engine/gpu" must be relative to the project root, not absolute
```

`ruu.json` also accepts `icon`, `queries` and `links` (packages the app may see, and the deep-link
schemes it answers). `docs/ANDROID_PLATFORM.md` covers what each one changes in the manifest.

The smallest app that puts a frame on the screen draws into a canvas and presents it:

```ruu check
import gfx;

extern "C" fn ruu_gfx_blit(x: int64, y: int64) -> int64;
extern "C" fn ruu_gfx_swap() -> int64;
extern "C" fn ruu_gfx_sleep(ms: int64);

fn main() {
  var c = gfx::new_canvas(1080, 2400);
  gfx::clear(c, gfx::rgb(20, 24, 32));
  gfx::draw_text_bitmap(c, "hello", 40, 80, 6, gfx::rgb(240, 240, 240));
  unsafe {
    ruu_gfx_blit(0, 0);
    ruu_gfx_swap();
    while true { ruu_gfx_sleep(500); }
  }
}
```

The three `extern "C"` declarations are the wrapper's graphics entry points: the canvas is memory
until `ruu_gfx_blit` uploads it to the surface and `ruu_gfx_swap` shows it. The loop at the end is
not decoration, it keeps the process alive so the frame stays on screen.

This program is compiled by the docs test but not run, because it never returns. The `import gfx;`
line is resolved against the module roots the build gives it.

## Build it

```sh
$ ruu build android main.ruu --out=build
```

```text
using ruu.json beside main.ruu (command-line flags override it)
apk built: build/dev.ruu.hello-debug.apk
sha256 454e1bef9101485b1e4b80e6fe9cff6beb9392e660c2a664135b5ea99192fdd0
apk: native libraries for arm64-v8a, x86_64
```

That is a 1,567,444-byte APK containing the dex wrapper, the manifest, the arm64 `libprogram.so`
and the x86_64 one the emulator uses. `--type` picks the artifact:

| `--type` | Writes |
|---|---|
| `debug-apk` (default) | `<package>-debug.apk`, signed with the debug key |
| `release-apk` | `<package>-release.apk`, signed with the release alias |
| `release-aab` | `<package>-release.aab`, the bundle for Play |

Release builds need a release key. Without one the build stops and tells you the command:

```text
ruu build android: keystore /home/you/.ruu/keystore/debug.json has no alias 'release': the aliases in it are 'debug'. Add one with 'ruu keygen --out=/home/you/.ruu/keystore/debug.json --alias=release --cn="Your Name"'
```

```sh
$ ruu keygen --out=$HOME/.ruu/keystore/debug.json --alias=release --cn="Your Name"
$ ruu build android main.ruu --type=release-apk --out=rel
$ ruu build android main.ruu --type=release-aab --out=aab
```

```text
key written: /home/you/.ruu/keystore/debug.json (alias release, cert sha256 090af35c...)
apk built: rel/dev.ruu.hello-release.apk
sha256 dd0473402c3a7b0d9ee6cd0ee967f61a6cb91e52dca0dcb4fab61ec7f89a6940
apk: native libraries for arm64-v8a, x86_64
aab built: aab/dev.ruu.hello-release.aab
sha256 cef5a72c69a04c3d027bac4b209add13d07d796092fd2ccf4d9f3bae1d424e25
aab: native libraries for arm64-v8a, x86_64
```

The line names the artifact it wrote: `apk built:` for an APK, `aab built:` for a bundle, and the
same word leads the library line under it. `tests/ai_guide.test.js` and `tests/android_image.test.js`
hold the `apk built:` wording, including that a failed build claims no artifact. The `aab built:`
half is not asserted by any test at this commit - this paragraph used to name
`tests/aab_output_wording.test.js`, which is on a branch and has never been on main - so a bundle
that printed the wrong word would not be caught.

Keep the keystore. A release key that is lost cannot sign an update for a package already on Play,
and a debug-signed APK cannot replace a release-signed one.

## Flags that cannot take effect are refused

A flag that cannot change the artifact is an error here, not something to accept and drop. Two on
`ruu build android` used to be ignored; both now stop the build with exit status 2 and say what the
flag would have had to do:

```sh
$ ruu build android main.ruu --cap=args
```

```text
ruu build android: --cap does nothing for an Android build, so it is refused rather than ignored: an Android app has no command line, so os::args and os::env are always available to it, and process:: is not available for the Android target, so there is no capability left for --cap to grant. Drop it from an Android build; --allow=<cap,cap> is the flag that restricts what a package may use (docs/CAPABILITIES.md).
```

```sh
$ ruu build android main.ruu --jni-class=dev.ruu.sample.Other
```

```text
ruu build android: --jni-class does nothing for an Android build, so it is refused rather than ignored: the wrapper's dex calls one fixed class (dev.ruu.app0.Program) and the library's JNI entry points are named after it, so a library built for another class would never be called. Drop it; --jni-class applies to a plain `ruu build --backend=llvm --target=aarch64-linux-android`.
```

`--cap` is still the flag for `ruu run` and `ruu test`, and `--jni-class` is still the flag for a
bare `--target=aarch64-linux-android` library build. A flag that does reach the build wins over the
project's own `ruu.json`, and it does so the same way whether the input is a `.ruu` entry or a
project zip (`tests/android_project.test.js`).

## What the build proves, and what it does not

Verified here, by running the commands above on a checkout of v1.0.0:

- the three artifacts are produced, with both ABIs in each
- the APK carries a v2 signature over the dex, the manifest and the `.so` files (the build refuses
  to write an APK it cannot sign): the file has 4 entries, `classes.dex` and
  `lib/arm64-v8a/libprogram.so` plus `lib/x86_64/libprogram.so`, and the APK signing block
- the AAB is a valid zip with `BundleConfig.pb`, `base/manifest/AndroidManifest.xml`,
  `base/dex/classes.dex`, both `base/lib/` ABIs, and a v1 JAR signature
  (`META-INF/MANIFEST.MF`, `RUU.SF`, `RUU.RSA`)

Not verified here:

- **install.** `adb install` was never run against these artifacts on this machine; there is no
  `adb` here. Whether a package installs is a property of the device and the manifest, and this
  page does not claim it.
- **run.** No app from this page has been launched on a device or an emulator by these commands.
- **the AAB through Google's tooling.** `bundletool` is not installed here, so the bundle has not
  been turned into APKs or checked by Play's own validator.
- **a physical ARM64 phone.** Nothing in this project has been run on an ARM64 device by the build
  tools. Device results in `docs/ANDROID_PLATFORM.md` come from the project owner's phone and are
  labelled as such there.

## Running it somewhere

The project's emulator harness is `tools/emu.sh`. It drives an APK through the wrapper's three
stages with `am start --es ruu_mode program`, captures screenshots, and writes an `ok`/`FAIL` line
per assertion. It needs `adb` and an emulator image and it points `PATH` at
`${ANDROID_HOME:-/usr/local/lib/android/sdk}`, so it runs on a machine that has the SDK, not on a
plain checkout. It was not run for this page.

What an emulator proves, and what it cannot:

| Question | Emulator | Device |
|---|---|---|
| the app starts and draws | yes, at API 30 | device-confirmed for the demo apps |
| one finger drags, taps and types | yes | device-confirmed for the text widget |
| two fingers at once | **no**: synthetic multi-touch is not a real gesture, and the harness records it as UNPROVEN | unproven |
| a physical rotation | **no**: `settings put system user_rotation` changes the setting, not the hinge | unproven |
| a real ARM64 build, thermals, battery, OEM skins | no | unproven in this project |

`docs/ANDROID_PLATFORM.md` states, per feature, which of these levels it has; its §"What proves it"
is the summary. Treat any capability there without a label as unproven rather than as working.

## Permissions and capabilities

Two separate gates, and getting one without the other produces an app that builds and then fails on
the phone:

- **The manifest permission.** `--permission=android.permission.CAMERA`, or `"permissions"` in
  `ruu.json`. Without it Android denies the call at run time.
- **The capability policy.** An Android build's policy is fixed rather than a flag: the app gets
  `os::env`, `os::args` and an open filesystem, because an app has no command line and needs to
  reach its own directory and the wrapper's bridge files. `--cap` is refused by name on an Android
  build (above), `--net-allow=<host>` still applies to `net::`, and `--allow=<cap,...>` is what
  restricts what a package may use.

A build that enables `net::` with `--net-allow` and forgets the INTERNET permission is refused by
name rather than shipped, because every socket call would fail with EACCES on the phone:

```text
ruu build android: net:: is enabled (--net-allow=example.com) but the manifest has no android.permission.INTERNET, so every socket call would fail on the phone: add --permission=android.permission.INTERNET (or "permissions": ["android.permission.INTERNET"] in a project file)
```

`net::` with TLS is refused for Android targets outright, with a message naming the missing
BearSSL archive for that target. Both refusals are quoted in `docs/ANDROID_PLATFORM.md`, and `docs/SECURITY.md` describes
what the policy is protecting.

### What a device run has proven, and what it has not

`tools/device-tests-tls.sh` is the device test for `net::` over TLS. It makes one HTTPS request to
example.com and asserts on the saved body, which has to contain `Example Domain`, plus a plaintext
request to the same TLS port as the control against a build whose TLS degraded to plaintext. That
path is proven on a device.

WebSocket is not proven on a device, and this paragraph exists so nobody reads "networking on
Android" as covering it. No device script makes a WebSocket assertion, and the only `wss` test in
the tree is `tests/wss.test.js`, which runs on the host. Proving a `wss://` upgrade needs a
WebSocket server the emulator can reach, and standing one up inside CI without a paid service or a
public endpoint that can break has not been done. A green device run says nothing about WebSocket.

## When the build stops

The diagnostics are the compiler's own, so they read like any other compile error: a bad import is
`E0401` with the list of paths it tried, an unknown name is `E0100`, and a build-level refusal
(unsupported target, missing archive, missing permission) is `E-BACKEND` with the reason in the
message. `docs/ERRORS.md` has every code with the message it is reported with.

`import android;` is documented in `docs/ANDROID_PLATFORM.md`: HTTPS GET and POST, a tone, the
accelerometer and the system keyboard, each as a call over the wrapper's file bridge.
