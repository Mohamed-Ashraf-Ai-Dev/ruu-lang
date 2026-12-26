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

Build:

    ruu build android apps/naql/main.ruu --package=com.moashraf.naql \
      --type=release-apk \
      --keystore=/workspace/naql/keys/naql-release.json \
      --key-alias=naql \
      --keystore-pass-file=/workspace/naql/keys/naql-release.pass

Verify what was actually signed, from the APK rather than the keystore:

    node tools/apk-fingerprint.mjs <apk>     # prints the certificate the installer sees

A release build with no `--keystore` refuses to sign rather than falling back to the
debug key: `keystore .../debug.json has no alias 'release'`.

If this fingerprint ever appears in `tools/apk-fingerprint.mjs` as a pin, the pin is
this app's and not PhysLab's.
