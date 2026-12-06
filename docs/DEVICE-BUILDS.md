# Device builds and the persistent signing key

APKs are signed with the JSON keystore at `~/.ruu/keystore/debug.json` (alias `debug`).
That keystore is the signing identity: two APKs signed with different keys cannot install
over each other, so a device build needs one persistent key, not a per-run debug key.

The persistent device key lives in the owner's vault as the login entry
"Ruu device signing keystore" (its password field holds the keystore JSON). It is not in
this repo and never goes through chat.

- CI device builds: the owner stores the keystore JSON once in their own secret store, and the
  build agent reads it from there into `~/.ruu/keystore/debug.json` before building, with the
  owner's approval for that use. Nothing about the key goes through chat or the repository. `ruu keygen` must NOT be run on the
  build machine afterwards, or it would replace the persistent key.
- GitHub Actions: if the secret `RUU_KEYSTORE_JSON` is set (keystore JSON as the value),
  both emulator workflows write it over the cached debug keystore before building, so
  workflow APKs share the device identity too. Without the secret the workflows keep
  using the cached debug key.
- Recovery: if every copy is lost, generate a new key (`ruu keygen --out=... --alias=debug
  --cn="Ruu Device"`), store it in the vault again, and reinstall the apps on the device
  once (the old key's installs cannot be upgraded).

The emulator workflows boot the AVD with `.github/ci/emu-boot.sh` instead of the
reactivecircus action's built-in boot, whose post-boot `input keyevent 82` races the input
service and fails runs with ServiceNotFoundException before the script gets a chance to
retry.

## A signing key has to outlive the machine that made it

An app's signing key is its identity on the phone. If the key is lost, the installed app can
never be updated in place: the only way out is to uninstall it (and lose its data) and install a
build signed with a new key. A key that exists only in `~/.ruu/keystore` on one build machine,
a CI runner or a sandbox that can be wiped, is one disk failure away from that. Copy the keystore
file somewhere that survives (the owner's vault or secret store) the first time a key is made
for an app that will ship, and before the first release build, not after.

`ruu keygen` helps in two ways. It writes to the file given by `--out` (default
`~/.ruu/keystore/debug.json`) under the name given by `--alias`, and one file can hold many aliases.
It refuses to replace an alias that already exists in that file and leaves the file untouched;
`--force` replaces it on purpose. `tests/keygen_keeps_keys.test.js` holds this. A build that
signs with the default keystore creates a `debug` key if the file does not exist yet, so a machine
that has never been given the persistent key will sign with a fresh one and the result cannot
update an install made with the persistent key.

Point the default at the persistent copy with `RUU_KEYSTORE` (a full path to the keystore JSON):

    export RUU_KEYSTORE=/path/that/survives/keystore.json
    ruu keygen --alias=release          # writes to $RUU_KEYSTORE, not ~/.ruu
    ruu build android app.ruu --package=dev.example.app --type=release-apk

Every later build signs with that file with no extra flags, so a rebuild after a restart or on a
new machine still updates the installed app. `--keystore` and `--out` still win over the variable
when a single command needs a different file. `tests/keygen_keeps_keys.test.js` covers the variable
as well as `--out`.
