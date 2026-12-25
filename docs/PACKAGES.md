# Packages: ruu.json, `ruu add`, and ruu.lock

A Ruu program could import files from its own tree and nothing else. This page describes the
package manager that sits on top of the module loader, so a program can import code that
lives in another package.

The scope is deliberately narrow, and this page says what is missing as plainly as what
works. **Versions are exact.** There are no ranges, no `latest`, and no "newest version that
fits". If you write `^1.0.0`, the command stops and says so.

## A package is a directory with a ruu.json

```json
{
  "name": "util",
  "version": "1.0.0",
  "entry": "lib.ruu",
  "dependencies": {}
}
```

| Field | Meaning |
|---|---|
| `name` | The package name. It is also the name other packages import it by, so it must be a valid identifier: letters, digits and `_`, starting with a letter or `_`. |
| `version` | Exact, `major.minor.patch`. |
| `entry` | The `.ruu` file that `import <name>;` resolves to. Every module of the package can be reached as `<name>.<path inside the package>`. |
| `dependencies` | Name to source. Optional; `{}` when a package has none. |

Unknown fields are refused rather than ignored, and every refusal names the file and the
field. JSON was chosen over TOML so the compiler keeps its promise of having no
dependencies: there is no second parser here to get wrong.

## C libraries: the `native` field

A project can also name the C libraries it links, and the build fetches or compiles them for the
target. That is a separate field rather than a dependency kind, because a C library is not a Ruu
package and nothing about it is imported:

```json
"native": { "xxhash": { "sources": ["xxhash.c"], "files": { "xxhash.c": { "url": "…", "sha256": "…" } } } }
```

`docs/NATIVE.md` is the whole rule: what each field means, why a URL must carry a `sha256`, where the
archive is cached, and what happens offline.

## Three kinds of dependency

```json
{
  "dependencies": {
    "util":  { "path": "../util" },
    "acme":  { "git": "https://example.com/acme.git", "rev": "3f2a9c1" },
    "fmt":   { "registry": "https://packages.example", "version": "1.2.0" }
  }
}
```

- **`path`** - a directory, read relative to the package that declares it. A string is
  shorthand: `"util": "../util"`.
- **`git`** - a repository at an exact `rev` (a commit or a tag). A branch name is refused:
  a branch moves and the build would move with it. `ruu add` fills in the commit it cloned.
- **`registry`** - a plain HTTP tree. For `<registry>/<name>/<version>.json` the registry
  returns the package's manifest plus every file it ships, as text:

  ```json
  {
    "name": "regpkg", "version": "1.2.0", "entry": "r.ruu", "dependencies": {},
    "files": { "ruu.json": "...", "r.ruu": "pub fn shout(x: int32) -> int32 { return x * 10; }\n" }
  }
  ```

  No archive format, so a vendored package is readable and diffable like any other source.
  A version the registry does not publish is an error, not a reason to try another version.

Any of the three may carry `"version": "1.2.3"` as well, to state the exact version the
requirement expects. It is checked against the package's own version and a mismatch is an
error (`E-PKG-0005`).

## `ruu add <source>`

```console
$ cat ruu.json
{
  "name": "app",
  "version": "0.1.0",
  "entry": "main.ruu",
  "dependencies": {}
}

$ cat ../util/ruu.json
{
  "name": "util",
  "version": "1.0.0",
  "entry": "lib.ruu",
  "dependencies": {}
}

$ cat ../util/lib.ruu
pub fn add(a: int64, b: int64) -> int64 { return a + b; }

$ cat ../acme/ruu.json
{
  "name": "acme",
  "version": "2.1.0",
  "entry": "acme.ruu",
  "dependencies": {}
}

$ cat ../acme/acme.ruu
pub fn twice(x: int64) -> int64 { return x * 2; }

$ ruu add ../util
added util@1.0.0 -> deps/util
wrote ruu.json and ruu.lock (1 package in the graph)

$ ruu add ../acme
added acme@2.1.0 -> deps/acme
wrote ruu.json and ruu.lock (2 packages in the graph)
```

The source forms are `../util` (path), `git+<url>#<rev>` (git, `--rev=` also works) and
`<name>@<version>` with `--registry=<url>`. `ruu add` fetches the package, resolves the whole
graph with it included, vendors every package into `deps/`, and only then writes `ruu.json`
and `ruu.lock`. A failed resolve writes nothing at all, so a conflict never leaves a
half-updated manifest behind.

`deps/` is generated output. It is rewritten from the resolved set on every `add`, so a
package removed from the manifest cannot linger and keep being importable.

## Importing a package

Resolution is directed by the package name:

```ruu fragment
import util;            // util's entry file, items are util::add, util::Thing
import util.strings;    // strings.ruu inside util, items are util::strings::split
```

Inside a package, imports of its own files work exactly as they always have: relative to
the importing file. Two packages that both contain `strings.ruu` cannot shadow each other,
because reaching into a package always goes through its name. A file in your own tree is
tried first, before any package, so a local module and a package of the same name do not
silently swap places: the local one wins.

A package may only import what it declares. If `acme` imports `util` without listing it, the
build stops with a located diagnostic:

```text
deps/acme/acme.ruu:1:1: error[E0405]: package 'acme' imports 'util' but does not list it in its own ruu.json dependencies
```

A program that is not inside a package behaves exactly as before: one file tree, no manifest,
no `deps/`.

## One version per name, or an error

Every module is linked into a single flat namespace, so `util::add` can exist once. Two
versions of `util` therefore cannot both be loaded, and resolution does not pretend
otherwise: a disagreement stops the command and names every requirement that took part.

```console restages
$ cat ruu.json
{
  "name": "app",
  "version": "0.1.0",
  "entry": "main.ruu",
  "dependencies": {
    "util": {
      "path": "../util"
    }
  }
}

$ cat ../util2/ruu.json
{
  "name": "util",
  "version": "2.0.0",
  "entry": "lib.ruu",
  "dependencies": {}
}

$ cat ../util2/lib.ruu
pub fn add(a: int64, b: int64) -> int64 { return a + b; }

$ cat ../acme/ruu.json
{
  "name": "acme",
  "version": "2.1.0",
  "entry": "acme.ruu",
  "dependencies": {
    "util": {
      "path": "../util2"
    }
  }
}

$ ruu add ../acme
error[E-PKG-0004]: two versions of 'util' are required: 1.0.0 and 2.0.0
  this package -> util@1.0.0 (path ../util)
  acme -> util@2.0.0 (path ../util2)
  one version per package name: every module is linked into a single flat namespace, so both cannot be loaded
  nothing was changed; align the requirements on one exact version
```

Nothing is upgraded, downgraded or nearest-matched to make a graph fit.

## ruu.lock

`ruu.lock` records the resolved graph: each package's exact version, where it came from, its
entry file, the integrity hash of its vendored tree, and its own dependencies.

```json
{
  "lockfileVersion": 1,
  "root": { "acme": "2.1.0", "util": "1.0.0" },
  "packages": {
    "util": {
      "version": "1.0.0",
      "source": { "kind": "path", "path": "../util", "resolved": "/home/me/util" },
      "entry": "lib.ruu",
      "integrity": "sha256-4b3f34ee...",
      "dependencies": {}
    }
  }
}
```

`ruu build`, `run`, `check` and `test` read the lock and never re-resolve. What they do
check is that `deps/` still holds exactly what the lock recorded:

- A missing package is restored from the source the lock names, and verified against the
  hash. This is what makes a deleted `deps/` recoverable without re-resolving anything.
- A changed package is an error (`E-PKG-0012`), not a silent rebuild:

  ```text
  error[E-PKG-0012]: deps/util does not match ruu.lock
    ruu.lock records sha256-4b3f34ee...
    deps/util holds  sha256-7dfe3e6f...
    restore the package, or run ruu add <source> for 'util' to accept the change
  ```

- A manifest that no longer agrees with the lock (`E-PKG-0007`) says to run `ruu add`.

A `path` dependency records where it resolved at add time (`resolved`). That is inherent to
a local path: unlike a git or registry source it is not something a lock can reproduce from
elsewhere. While that directory exists, `deps/` can always be restored from it.

## The package cache

Fetched git and registry packages are kept in a per-user cache: `$RUU_CACHE_DIR`, else
`$XDG_CACHE_HOME/ruu/packages`, else `~/.cache/ruu/packages`. `RUU_CACHE=off` disables it.

- A git entry is keyed by repository URL plus the full commit; a registry entry by registry,
  name and exact version. Path dependencies are never cached.
- Each entry stores the integrity hash of its tree and is re-hashed on every read. A damaged
  entry, or one that does not match the hash in `ruu.lock`, is removed and fetched again.
- With `RUU_OFFLINE=1` nothing is fetched. A package that is not cached fails with
  `E-PKG-0016`. A deleted `deps/` is restored from the cache even if the repository or
  registry is gone.

## Git revs

A `rev` is a commit or a tag. A branch name is refused (`E-PKG-0014`). When the rev is a tag
or a short commit, the lock also records the full `commit`. On restore, a tag that now points
at a different commit is refused (`E-PKG-0015`). Changing a dependency's source in `ruu.json`
without updating the lock is `E-PKG-0007`.

## Library functions (compiler/package/project.js, cache.js)

These are tested through the module API (`tests/package_cache.test.js`) and exposed as CLI
commands.
`removeDependency(dir, name)`, `relock(dir)` (re-resolve, ignoring old pins, returns changes),
`verifyProject(dir)` (offline, no writes), `renderTree(dir)`, `cacheList`, `cacheVerify`,
`cacheClean`. Commands: `ruu remove <name>`, `ruu lock`, `ruu verify`, `ruu tree`,
`ruu cache list|verify|clean`.

## What is not implemented

- **No version ranges and no `ruu update`.** Changing a version means editing the exact
  version in the source and running `ruu add` again.
- **No private-registry authentication** and no registry search or publishing.
- **No binary artifacts.** A package ships its source tree.
- **A git or registry package cannot depend on a local `path`.** Only its own tree is
  fetched, so there is no neighbouring directory to point at; the error says so
  (`E-PKG-0013`).
- **No `ruu install`.** Restoring `deps/` from the lock is part of `build`/`run`, so a
  separate install step would only repeat it.

## Where the code is

| File | What it does |
|---|---|
| `compiler/package/manifest.js` | reads, validates and writes `ruu.json`; the source forms; exact-version refusals |
| `compiler/package/sources.js` | fetches a package from a path, git or registry into one shape: manifest plus files |
| `compiler/package/resolve.js` | the graph, the one-version rule, and the conflict error |
| `compiler/package/lock.js` | `ruu.lock` and the tree integrity hash |
| `compiler/package/project.js` | `ruu add`, and what `run`/`build`/`check`/`test` prepare before compiling |
| `compiler/modules/loader.js` | resolves package imports through the roots it is given, and reports `E0405` through the package policy hook |

The loader stays the only place that resolves an `import`. The package manager hands it a
list of roots and a policy hook; it does not compile anything itself and does not add a
second path into the compiler.
