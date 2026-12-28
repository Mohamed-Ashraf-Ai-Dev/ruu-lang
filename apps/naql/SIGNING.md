# naql: the release signing key

An app's signing key cannot be replaced once a build is on a phone: a different key
means `INSTALL_FAILED_UPDATE_INCOMPATIBLE`, and the only way past it is to uninstall,
which throws the app's data away. So the key's identity is recorded here, and the key
itself is never in this repository.

| | |
|---|---|
| package | `com.moashraf.naql` |
| alias | `naql` |
| subject | `CN = Mohamed Ashraf` |
| key | RSA 4096, self-signed |
| validity | 2026-12-26T20:32:43Z .. 2056-12-18T20:32:43Z |
| certificate SHA-256 | `C8:33:CE:47:EE:12:B8:D7:01:96:23:6E:86:47:AB:9F:50:D1:0E:A5:0C:64:9F:A4:D7:99:0D:95:B6:66:68:1B` |
| keystore | `/workspace/naql/keys/naql-release.json` (scrypt + AES-256-GCM) |
| password file | `/workspace/naql/keys/naql-release.pass` |

## The release build, exactly as it is run

    RUU_ZIG=/tmp/zig-x86_64-linux-0.17.1/zig \
    node bin/ruu.js build android apps/naql/main.ruu \
      --package=com.moashraf.naql \
      --type=release-apk \
      --keystore=/workspace/naql/keys/naql-release.json \
      --key-alias=naql \
      --keystore-pass-file=/workspace/naql/keys/naql-release.pass \
      --out=/tmp/apk-rel

Output lands at `/tmp/apk-rel/com.moashraf.naql-release.apk`. The package flag is
repeated even though ruu.json carries it, so a stray edit to the manifest cannot
change what the artifact calls itself.

In CI the same build runs with the keystore decoded from `NAQL_KEYSTORE_B64` and the
password from `NAQL_KEYSTORE_PASS`; the workflow refuses by name if either is absent,
and checks the keystore's certificate against the pin above before it builds anything.

Verify what was actually signed, from the APK rather than the keystore:

    node tools/apk-fingerprint.mjs <apk>     # prints the certificate the installer sees

**When the key cannot be found, the build refuses.** A `--type=release-apk` build with
no `--keystore` fails with `keystore ~/.ruu/keystore/debug.json has no alias 'release'`
and writes no APK: it does not fall back to the debug key. That refusal is the only
thing standing between a forgotten flag and a release signed with the wrong key, which
on a phone he has installed is an app that can never be updated, only uninstalled.

The password is also in the user's Instinct vault, entry **naql release signing
keystore** (kind login, username `naql`), which is the copy that survives this machine.

If this fingerprint ever appears in `tools/apk-fingerprint.mjs` as a pin, the pin is
this app's and not PhysLab's.

**The key is never committed here.** This repository has a GitHub remote
(`Mohamed-Ashraf-Ai-Dev/ruu-lang`), and an encrypted private key in a repository that
may be pushed is a key that is one password away from being public forever. The
keystore lives outside the repository; this file is how a future builder recognises
the key they have, or knows that the one they have is not it.
