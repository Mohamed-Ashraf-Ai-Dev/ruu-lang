# Distribution

How ruu reaches a user's machine, and how a release is laid out. The tool that builds the
standalone artifacts is `tools/dist.mjs`; the release workflow
(`.github/workflows/release.yml`) runs it and attaches its output.

## What a user needs

Ruu is distributed from this repository's GitHub releases, not from the npm registry
(package.json is `private`, so `npm publish` refuses to run). Two ways to install:

1. **The standalone tarball** (no Node.js, no npm needed). Download
   `ruu-lang-<version>-<platform>.tar.gz`, unpack it anywhere, and put its `bin/`
   directory on your PATH (or call `bin/ruu` directly). The tarball carries its own
   Node.js runtime; nothing is installed system-wide.
2. **The package tarball** (`ruu-lang-<version>.tgz`), for machines that already have
   Node.js 20+: `npm i -g ./ruu-lang-<version>.tgz`.

Every artifact on a release carries a checksum in `sha256sum -c` format: the standalone
tarballs are listed together in `SHA256SUMS.txt` (written by `tools/dist.mjs`), and the
package tarball has its own `ruu-lang.tgz.sha256` (written by the release workflow).

## The standalone layout

One tarball per platform: `linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`,
`win-x64`. All platforms use `.tar.gz`: Windows 10 and later extract it with the
built-in `tar`, and keeping one archive format keeps the release (and its checksums)
uniform.

```text
ruu-lang-<version>-<platform>/
  bin/ruu          POSIX launcher (sh)
  bin/ruu.cmd      Windows launcher
  runtime/         the official Node.js distribution for the platform, unpacked flat
  lib/             the ruu package (exactly the package.json "files" set + package.json)
  INSTALL.txt      the short version of this document
  zig/             OPTIONAL: a zig distribution unpacked here enables native builds
```

The launchers exec the bundled runtime against `lib/bin/ruu.js` with every argument
forwarded. They resolve their own directory, so the unpacked tree can live anywhere and
be moved as a unit. `ruu --version` reports the version and build id from
`lib/package.json`, so the tarball and the CLI cannot drift apart.

## Provenance

`tools/dist.mjs` downloads the official Node.js distribution from
`https://nodejs.org/dist/v<version>/` and verifies it against the `SHASUMS256.txt`
published next to it **before unpacking**; a tarball that is not listed, or hashes
differently, stops the build and the cached file is deleted. The Node.js license travels
inside `runtime/`. The ruu side ships exactly the files the npm tarball ships, so the two
install routes cannot diverge in content.

## zig and the native backends

Running and checking programs, and `--backend=js`, need nothing beyond the tarball.
`--backend=llvm` and `--backend=wasm` drive the clang inside a zig distribution. zig is
not bundled: it is a single large download with its own release cadence, and a user who
never builds natively should not pay for it. The compiler finds zig in this order:

1. `RUU_ZIG` pointing at the binary;
2. a `zig` on the PATH;
3. a `zig/` directory unpacked next to the install (next to `lib/`), or next to the
   repository root in a checkout.

## Why not a single-file binary

A Node.js single-executable-application build would give one file per platform, but it
bundles a specific Node.js patch release into a blob that is harder to inspect, and the
launchers above already make the runtime invisible. The layout here keeps every byte
accounted for: the runtime is the byte-identical official distribution, the package is
the byte-identical release content, and both are replaced wholesale by unpacking a newer
tarball.

## The release process

A tag `v<version>` (matching package.json) triggers the release workflow:

1. test the tree (`npm test`) and run the conformance suite;
2. `npm pack` the package tarball, check its file set, and smoke-install it the way the
   README describes;
3. `node tools/dist.mjs --platforms=all` for the standalone tarballs, then extract the
   linux-x64 one and smoke it (version, run, a native build against the workflow's zig);
4. attach everything — package tarball, standalone tarballs, and the checksum files — to
   the release with generated notes.

## What a release ships, and what was run

Every release attaches five standalone tarballs and the package tarball. One of them is executed by
the workflow; the rest are built and checksummed, and that difference is stated in the release body.

| artifact | built | run |
| --- | --- | --- |
| `ruu-lang-<version>-linux-x64.tar.gz` | yes | yes: `env -i PATH=/nonexistent`, `--version`, `run`, a native build, then the binary |
| `ruu-lang-<version>-linux-arm64.tar.gz` | yes | never |
| `ruu-lang-<version>-darwin-x64.tar.gz` | yes | never |
| `ruu-lang-<version>-darwin-arm64.tar.gz` | yes | never |
| `ruu-lang-<version>-win-x64.tar.gz` | yes | never |
| `ruu-lang-<version>.tgz` (the npm package) | yes | yes: installed into a throwaway prefix, run, and a native build from it |

`docs/COMPATIBILITY.md` is the record of which platform has been run and on which tree; this table is
what the release workflow does. The release notes must repeat it, because the person downloading the
darwin-arm64 tarball reads the release page and not this file.

A vendored archive (`compiler/backend/vendor/*/lib*.a`) is never part of any artifact. It is a build
output for one target, built by zig on the machine that needs it, and the reason it cannot be shipped
on a platform's behalf is that the suffix in its name is a filename and not a probe: the compiler
looks for `lib<name>-host.a` (`vendorSuffix` and `vendorArchive` in `compiler/backend/llvm.js`) and
never checks that the archive it finds was built for the machine reading it. A linux
`libsqlite-host.a` inside the darwin-arm64 tarball is therefore exactly the file that tarball's first
build would find, and the link would fail on a wrong-architecture archive instead of reaching the
refusal that names `build.sh`. The release job cannot build them on the platforms' behalf either: it
can only produce `-host` archives for its own machine, and all five platforms look for the same name.
The sources do ship, and the compiler builds the archive into a per-user cache on first use
(`$RUU_CACHE_DIR`, else `$XDG_CACHE_HOME/ruu`, else `~/.cache/ruu`, else `$TMPDIR/ruu-cache-<uid>`).

What that costs the user, stated here because it is a requirement rather than a footnote: a program
that needs one of these archives now needs zig on the machine that builds it, where a shipped archive
would have needed nothing, and on Windows the cache build runs `sh build.sh`, so it needs a POSIX
`sh` as well. A machine with neither gets the refusal that names the script instead of a binary that
fails to link, which is the state this change chooses deliberately. `docs/STABILITY.md` already says
Windows is untested in this tree.

Both the npm package and the standalone tarballs exclude the archives (`package.json`'s `files`
negation and `tools/dist.mjs`'s copy filter, pinned by
`tests/pack_no_vendor_archives.test.js`).

## Stated, not pinned

Two things a release depends on that no file in this tree pins:

- **The Java compiler that builds the APK's wrapper dex.** CI uses java 17 (`release.yml`,
  `setup-java`), but `tools/build-wrapper.sh` takes whatever `javac` is on the PATH or `RUU_ECJ`
  names, and `docs/ANDROID_PLATFORM.md` says any JDK works. The dex bytes depend on that compiler,
  so an APK is reproducible only on a JDK-17 machine. Nothing claims byte-reproducibility; this is
  the reason it could not claim it.
- **The runner image.** Every job runs on `ubuntu-latest`, and the browser suites install Chrome from
  the distribution. The artifacts are checksummed, but the gate's environment drifts underneath it: a
  suite that passes today may be measuring a different Chrome next month.

## Deliberate limits, for now

- No code signing and no notarization yet; macOS Gatekeeper will ask the user to allow
  the bundled `node` the first time. The checksum file is the integrity story until
  signing is added.
- The standalone runtime follows the Node.js version the release was built with
  (`--node-version` overrides). LTS lines only.
- Windows is verified to the artifact-and-headers level in CI, like the Windows compile
  target: the tarball is built and enumerated, but not executed on a Windows runner.
