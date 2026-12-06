# The push app, as bytes, for the emulator check

`dev.ruu.push-debug-4.apk` is the fourth build of the push app, Dec 6 2026, sha256
9bfb3909f7accd9e7524676416405c070e0c8cdc2d7df3b50f2b9415c87513f5, 9,690,450 bytes, package
dev.ruu.push, minSdk 24, targetSdk 35. sha256 is in `SHA256SUMS`; the `push-check` job refuses to
install it if the file does not match.

It supersedes debug-3, whose process died on the Firebase background thread with
`NoClassDefFoundError: androidx.datastore.preferences.core.PreferencesKeys` at `IidStore.<clinit>`
right after `getToken` was asked - a vendored dependency missing from the dex, not the API key.
debug-4's dependency set is a resolved closure of 68 artifacts instead of a hand-built list, and the
build walks the finished dex and refuses a build that names a class it does not contain (run against
debug-3 it names 18 missing classes; debug-4 passes).

It is here because the app is not in this repo yet: the capability lane builds it in its own
workspace from `examples/push` plus unmerged wrapper work, so there is no source for CI to build.
Verifying the exact bytes a person was given is the honest thing to do in that state - a rebuild
would prove something about different bytes.

Delete this directory the day `examples/push` lands and the job builds the app itself; the job
already prefers a URL or another run's artifact over this fixture, so it needs no other change.
