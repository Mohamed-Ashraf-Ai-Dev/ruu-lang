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
