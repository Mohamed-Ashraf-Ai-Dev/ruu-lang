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

Neither route needs a C compiler. The vendored C libraries that `text::`, `sql::`, `img::` and
`net::https_*` link - BearSSL, SQLite, FreeType, HarfBuzz, SheenBidi, stb - are built by each
vendor directory's `build.sh` through `zig cc`, so a system C compiler does not replace zig; a
program that needs one and has no archive is refused at build time with the command to run, for
example `this program uses sql:: but the vendored SQLite archive is not built for the host target:
run compiler/backend/vendor/sqlite/build.sh first`.

## The standalone layout

One tarball per platform: `linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`,
`win-x64`. All platforms use `.tar.gz`: Windows 10 and later extract it with the
built-in `tar`, and keeping one archive format keeps the release (and its checksums)
uniform. Of these, `linux-x64` is executed evidence (the workflow unpacks it and runs
`bin/ruu --version`, `run` and a native build under `env -i PATH=/nonexistent`), and the other
four are built-only: produced, unpacked and enumerated, never run.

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

## Deliberate limits, for now

- No code signing and no notarization yet; macOS Gatekeeper will ask the user to allow
  the bundled `node` the first time. The checksum file is the integrity story until
  signing is added.
- The standalone runtime follows the Node.js version the release was built with
  (`--node-version` overrides). LTS lines only.
- Windows is verified to the artifact-and-headers level in CI, like the Windows compile
  target: the tarball is built and enumerated, but not executed on a Windows runner.
