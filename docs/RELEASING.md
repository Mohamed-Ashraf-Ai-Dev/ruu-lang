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

1. Set the version, and check that the number the CLI prints is that same number. Three things
   have to agree - `package.json`, what `ruu --version` prints, and the tag name - and the
   evidence is the commands' own output pasted into the release notes, not a claim that they
   were checked:

       node -p "require('./package.json').version"    # -> 0.9.0
       node bin/ruu.js --version                      # -> ruu 0.9.0+<sha git reports for this tree>
       git tag v0.9.0                                 # the tag name

   `tests/version.test.js` fails if those disagree, and it also fails if the install docs print
   a version or a tarball name that is not this one, so a bump that misses a page is red and not
   shipped. Add the matching `## <version>` section at the top of `CHANGELOG.md` in the same
   commit.
2. Run the suite and the conformance matrix locally if you can:

       npm test
       node conformance/run.js

   Both need `zig` on the PATH for the llvm and wasm backends. Without it part of the suite
   is skipped, which is not a release check.
3. Commit, then tag and push the tag:

       git tag v<version>
       git push origin v<version>

4. The `Release` workflow (`.github/workflows/release.yml`) then refuses to continue unless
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

## The version and the tag

`ruu --version` prints one number: the version in `package.json`. The tag is that number with a
`v` in front, and the Release workflow refuses a tag that does not match `package.json`.

There is no build id in any file. There used to be one, `<version>-<short sha>` in
`package.json`; a commit cannot name itself, so the commit that wrote it was never the commit it
pointed at, and it had drifted into naming a sha that is not an object in this repository at all.
Nothing in this tree holds a sha now.

The sha comes from the checkout at run time instead: `ruu --version` prints `ruu <version>` and,
when the package directory is the top of its own git checkout, `+<short sha>` after it, which is
semver build metadata. If the working tree has uncommitted changes the suffix ends `-dirty`, and
a `git status` that cannot be read counts as dirty: the sha names the commit that is checked out,
and `-dirty` says the running tree is not that commit. A build from any head therefore names its own tree, and a bug report that
says `ruu 0.9.0+1a2b3c4` can be reproduced. An installed package prints the bare version, because
there is no checkout to name and it must not borrow the sha of the repository it is installed
into. The provenance of a release lives on the tag: the tag annotation carries the sha and the
URL of the full dispatch that ran on that exact sha, and no tag goes on a sha whose green came
from a different tree.

The rule that comes out of that: nothing in the tree may claim to name a tree without something
that checks it. A version string and a tag are checked against each other by the Release
workflow; a runtime sha is checked by being read from the tree that is running.

## What a user does

Download the tarball from the releases page and install it:

    npm i -g ./ruu-lang-0.9.0.tgz
    ruu --version

Or clone the repository and install from the checkout:

    git clone https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang && cd ruu-lang
    npm install -g .

Both are in the README's Install section, which is the copy that has to stay true.

## Version numbers

`0.x` until the language stops changing in ways that break programs. Within `0.x`, a minor
bump may break source compatibility; that is the point of the leading zero. Every bump gets a
`CHANGELOG.md` section saying what changed for someone with existing code, not only what was
added.

## The repository URL

The source is public at https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang, and the docs, this
README's install section and `package.json`'s `author.url` all carry it. One thing is still
missing there: `package.json` has no `repository` field, so npm cannot link the package to its
source. It is one line when someone wants it:

    "repository": { "type": "git", "url": "https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang" }

Nothing else in the release path depends on the URL: the workflow uses `GITHUB_REF_NAME` and
the checkout it is already on.
