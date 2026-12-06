# The push app, as bytes, for the emulator check

`dev.ruu.push-debug-3.apk` is the third build of the push app, Dec 6 2026, sha256
20254aa4e03684f64458960d9a8d95674f646988ba7823ff530bc5c05b031114. It supersedes debug-2, which
crashed in onCreate on FirebaseInitProvider before drawing anything; this one drops that provider,
puts the same initializeApp call behind a try/catch, and carries the vendored AARs' resources and a
generated R.java per package, so the gms R$string class the crash named now exists (classes2.dex). sha256 is in `SHA256SUMS`; the
`push-check` job refuses to install it if the file does not match.

It is here because the app is not in this repo yet: the capability lane builds it in its own
workspace from `examples/push` plus unmerged wrapper work, so there is no source for CI to build.
Verifying the exact bytes a person was given is the honest thing to do in that state - a rebuild
would prove something about different bytes.

Delete this directory the day `examples/push` lands and the job builds the app itself; the job
already prefers a URL or another run's artifact over this fixture, so it needs no other change.
