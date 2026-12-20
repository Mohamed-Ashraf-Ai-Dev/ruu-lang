# Releasing Ruu

Ruu ships from GitHub releases. It is not published to the npm registry, and
`package.json` is marked `private`, so an accidental `npm publish` fails instead of
pushing a 0.1 compiler to a public registry.

## What a release is

One tag, and these assets on it:

- `ruu-lang-<version>.tgz` - the package, built by `npm pack` from the tagged tree, for a
  machine that already has Node.js 20 or newer.
- `ruu-lang.tgz.sha256` - the checksum of that file, in `sha256sum -c` format.
- `ruu-lang-<version>-<platform>.tar.gz` - the standalone tarballs, one per platform
  (`linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`, `win-x64`), each carrying its own
  Node.js runtime. Built by `tools/dist.mjs`, laid out in docs/DISTRIBUTION.md.
- `SHA256SUMS.txt` - the checksums of every standalone tarball.
- The source archives GitHub generates for the tag.

A user installs one of the two tarballs, so both are built and checked by the workflow before
anything is attached.

## Cutting one

1. Bump `version` in `package.json` and add the matching `## <version>` section at the top of
   `CHANGELOG.md`.
2. Write `docs/RELEASE-NOTES-<version>.md`, in the shape of the previous release's notes, and get it
   reviewed **before the tag exists**. The `Release` workflow refuses to publish without it, at the
   last step, after every test and both tarball smokes have passed: run `47827406514` stopped with
   `no docs/RELEASE-NOTES-1.0.1.md in the tree at v1.0.1: the release notes are a reviewed file and
   this step will not publish generated ones instead`. That gate is right and this step is the one
   the process was missing: a release body assembled from commit messages is what it exists to
   prevent. The notes must also say what was run, in the body and not only in
   `docs/COMPATIBILITY.md`: "attached: five standalone tarballs; only linux-x64 is executed by this
   workflow; macOS and Windows are built and checksummed, never run". Whoever downloads the
   darwin-arm64 tarball reads that page and nothing else.
3. Run the suite and the conformance matrix locally if you can:

       npm test
       node conformance/run.js

   Both need `zig` on the PATH for the llvm and wasm backends. Without it part of the suite
   is skipped, which is not a release check.
4. Land the tree on `main` through a pull request with the full CI. That merge is the gate
   commit, and the run that measured it is the run the release names.

5. Seal the build id on top of the gate commit, in a commit that carries only the seal edits:

       node tools/seal-build-id.mjs
       node bin/ruu.js --version      # ruu <version> (build <version>-<short sha>)

   The seal names the commit the gate ran on, and it is what a support conversation reads back off
   a user's machine. It used to be a paragraph on this page with no command behind it, and three
   releases shipped the value the 1.0.0 seal wrote: v1.0.1, v1.0.2 and v1.0.3 all carry
   `buildId: 1.0.0-235a777`, so a 1.0.3 binary printed `ruu 1.0.3 (build 1.0.0-235a777)`. The
   workflow in the next step refuses a tag whose build id does not start with the tag's own
   version, so this cannot be skipped again.

6. Cut the tag on that seal commit - not on a commit whose green belongs to an earlier one. The tag
   is annotated and its message records the gate run's URL, so the release head and the run that
   measured it are both readable from the tag:

       git tag -a v<version> -m "Ruu <version>; full run: <run url>"
       git push origin v<version>

7. The `Release` workflow (`.github/workflows/release.yml`) then refuses to continue unless
   the tag matches `package.json`, installs zig 0.17.1, runs `npm test` and
   `node conformance/run.js`, packs the tarball and checks that it carries `crypto/` and none
   of `tests/`, `conformance/`, `.github/`, `node_modules/` or a stray `*.rej`/`*.orig`, writes
   `ruu-lang.tgz.sha256`, installs the tarball into a throwaway prefix and smokes it from a
   directory that is not the checkout (`ruu --version`, `ruu run`, a js build, an llvm build
   and the native binary), builds the standalone tarballs with `tools/dist.mjs --platforms=all`,
   smokes the `linux-x64` one with `env -i PATH=/nonexistent` so it proves it needs no system
   node (and with `RUU_ZIG` for the native build), and finally creates the GitHub release with
   the package tarball, its sha256, the standalone tarballs and `SHA256SUMS.txt` attached.

If any step fails there is no release. Fix the tree and tag again with a new version; do not
move a tag that a release was already created for.

## The build id

The build id in `package.json` (`ruu --version` prints it) is set at the seal, not before. It
names the commit the full gate ran on, `<version>-<short sha>`, and the tagged release commit
differs from that one only by the seal edits: the build id, version text, counts, the changelog
and the regenerated conformance matrix. The source archive of the tag carries its own sha256
next to the tarball's.

`node tools/seal-build-id.mjs` writes it, against `HEAD` or a commit you name, and
`node tools/seal-build-id.mjs --check` exits 1 when `package.json` is not sealed for the commit it
is run on. The `Release` workflow refuses a tag whose build id does not start with the tag's own
version, which is what makes this a step rather than a paragraph.

## What a user does

Download the tarball from the releases page and install it:

    npm i -g ./ruu-lang-1.0.0.tgz
    ruu --version

Or clone the repository and install from the checkout:

    git clone https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang && cd ruu-lang
    npm install -g .

Both are in the README's Install section, which is the copy that has to stay true.

## Version numbers

The current release is the `version` in `package.json`; `0.7.0` was the first public one. A major bump is what may break
source compatibility, a minor bump adds without breaking. Every bump gets a `CHANGELOG.md` section
saying what changed for someone with existing code, not only what was added.

## The repository URL

The source is public at https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang, and the docs, this
README's install section and `package.json`'s `author.url` all carry it. One thing is still
missing there: `package.json` has no `repository` field, so npm cannot link the package to its
source. It is one line when someone wants it:

    "repository": { "type": "git", "url": "https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang" }

Nothing else in the release path depends on the URL: the workflow uses `GITHUB_REF_NAME` and
the checkout it is already on.
