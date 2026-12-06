# The push app, as bytes, for the emulator check

`dev.ruu.push-debug-2.apk` is the second of the two builds handed to Mohamed on Dec 6 2026, and the
one that runs (the first died before any of our code executed). sha256 is in `SHA256SUMS`; the
`push-check` job refuses to install it if the file does not match.

It is here because the app is not in this repo yet: the capability lane builds it in its own
workspace from `examples/push` plus unmerged wrapper work, so there is no source for CI to build.
Verifying the exact bytes a person was given is the honest thing to do in that state - a rebuild
would prove something about different bytes.

Delete this directory the day `examples/push` lands and the job builds the app itself; the job
already prefers a URL or another run's artifact over this fixture, so it needs no other change.
