# C libraries a project declares

A Ruu program can call any C library whose archive it links with `--link`. This page is the step
before that: the library is named in the project's own `ruu.json`, the build fetches or reads its
files, compiles them for the target with the same `zig cc` the rest of the compiler uses, and links
the result. No C glue, no build engineer, and no change to the compiler to add a library.

The mechanism is the one the vendored libraries already take - a per-target archive in a per-user
cache, keyed by a hash of what goes into it, built on first use, refused with a message a person can
act on. What is new is that the list comes from the project instead of from a hard-wired function in
the backend.

## The declaration

`ruu.json`, beside the entry file:

```json
{
  "name": "native_xxhash",
  "version": "1.0.0",
  "entry": "main.ruu",
  "native": {
    "xxhash": {
      "sources": ["xxhash.c"],
      "include": ["."],
      "files": {
        "xxhash.c": "xxhash.c",
        "xxhash.h": "xxhash.h"
      }
    }
  }
}
```

| Field | Meaning |
|---|---|
| `sources` | The `.c` files to compile, in order. Every one of them must also appear in `files`, so the build never reads a file the declaration did not account for. |
| `include` | Directories added with `-I`, relative to the library's own files. Defaults to `["."]`. |
| `defines` | `-D` values, such as `["XXH_NO_STDLIB"]`. Optional. |
| `files` | Every file the build may read. A value is either a relative path (vendored in the project, no digest needed) or `{"url", "sha256"}`. |

**`examples/native-xxhash` vendors its two files as relative paths, and that is deliberate.**
A required CI gate builds every example for Android, and a gate that has to reach
`raw.githubusercontent.com` fails on somebody else's load rather than on anything in the project -
it did, with `HTTP 503 Backend.max_conn reached` from the runner's shared IP. So the example is
hermetic: the two files are in the tree and the build never touches the network. The `url` path is
not left untested by that - `tests/native_libs.test.js` drives a local HTTP server for all three of
its cases (an unpinned url, a digest mismatch, and an offline build), which is where a fetch belongs:
in a test that controls the server, not in a gate that depends on one.

A `url` **must** carry a `sha256`. An unpinned fetch is refused at manifest validation with
`E-PKG-0005`, because a build that takes whatever the network hands it and calls it a dependency is a
supply-chain hole with a nice manifest. A relative path needs no digest: the file is in the tree, and
its bytes go into the cache key, so editing it is a rebuild.

## The program

Nothing is generated. The program declares the C function it calls, as it would for a library passed
with `--link`:

```ruu check
extern "C" fn XXH64(input: bytes(len), len: int64, seed: uint64) -> uint64;

fn main() {
  let abc = binary::from_utf8("abc");
  unsafe { print(to_string(XXH64(abc, 3, 0))); }
}
```

`bytes(len)` is the parameter shape for a C `const void*` plus its `size_t` count: one pointer, with
the count read from the named parameter. `docs/FFI.md` has the whole boundary.

## The build

```sh
$ ruu build examples/native-xxhash/main.ruu --backend=llvm
native: xxhash for this machine -> /home/you/.cache/ruu/native/xxhash-8c6c897097a2/libxxhash-host.a
wrote examples/native-xxhash/build/program
linked C libraries (statically, in this order): /home/you/.cache/ruu/native/xxhash-8c6c897097a2/libxxhash-host.a
```

```sh
$ ./examples/native-xxhash/build/program
XXH64("", seed 0) = ef46db3751d8e999
XXH64("abc", seed 0) = 44bc2cf5ad770999
```

The archive is built once per project, per target and per declaration: the cache key hashes the
target triple, the sources, the include list, the defines and every file (a URL entry by the digest
the manifest pins, a vendored entry by its bytes). A declaration that changed is a different
directory, so an upgraded declaration never links a stale archive.

## Offline

The cache is the only thing that may satisfy a build without the network. A library whose files are
already cached builds with no network at all. A file that is not cached and cannot be fetched refuses:

```text
error[E-BACKEND-ENV]: llvm cannot build here: C library 'xxhash': 'xxhash.c' is not cached for this
project and target and could not be fetched from https://…: … The build does not fall back to
another cache entry: a different hash is a different library. Re-run with the network, or vendor the
file as a relative path
```

A `sha256` mismatch refuses and prints both digests, and the downloaded bytes are deleted rather than
written to the cache - a cache that holds the wrong bytes would satisfy later builds with them.

The cache lives where the vendored archives live: `RUU_CACHE_DIR` if set, else
`$XDG_CACHE_HOME/ruu`, else `~/.cache/ruu`, else a directory under the system temp. Deleting
`<cache>/native` is always safe; the next build recreates it.

## What this does not do

- **C only.** A C++ library needs the `c++` driver and name mangling; declare an `extern "C"` shim
  and compile it with the library, which works because the shim is a `.c` file in `sources`.
- **No link flags.** A library that needs `-lm` or a second archive is not expressible yet; declare
  the second archive as its own entry and the link order follows the declaration order.
- **No system headers beyond the target's own.** `zig cc` carries the libc headers for each target;
  a library that needs a package's headers has to vendor them in `files` like any other file.
- **Only when the program declares an `extern "C"`.** A project that names a library but calls no C
  does not pay for it: the library is not built.

## Adding an existing library in one command

`ruu add --c` binds a C library that is already built - a system library, or an archive in the
project - in one step. Before it, three things had to be done by hand and two of them could be
wrong in a way that still compiled: find the archive, write one `extern "C"` line per symbol, and
remember `--link` on every build.

```sh
$ ruu add --c=z --symbols=zlib.binding
bound 2 symbols from /usr/lib/x86_64-linux-gnu/libz.a
every symbol is exported by the archive (checked with nm -g --defined-only)
wrote c/z/mod.ruu
ruu.json: modules += "c", link += "/usr/lib/x86_64-linux-gnu/libz.a"
```

The binding file is one line per symbol, `#` starting a comment:

```text
# what this project uses of zlib
zlibVersion: borrowed string()
crc32: uint64(crc: uint64, buf: bytes(len), len: uint32)
```

The type spellings are the ones `docs/C_ABI.md` documents for `extern "C"`, so the module it writes
is the module a person would have written: `c/<name>/mod.ruu`, one `pub extern "C"` per line, called
as `z::crc32(...)` inside `unsafe { }`. `--symbol='crc32: uint64(...)'` binds one symbol without a
file, and the command is idempotent - re-running it rewrites the module and the manifest entry.

**It does not parse C headers, on purpose.** A header parser is a compiler: macros, typedef chains,
conditional compilation and a hundred small judgements per file. A command that half-parses C
produces a wrong binding that compiles, which is the worst outcome available because it looks like it
worked. So the signatures come from the binding file, and everything the command adds on top -
resolving the library, proving each symbol is really exported, writing the module, wiring the
manifest - is the part a person should not have to do twice.

The two refusals name what is missing, because they are what a person actually hits:

```text
ruu add --c: no C library named 'nosuchlibxyz' was found
  looked for libnosuchlibxyz.a in: /tmp/zp/c/nosuchlibxyz/libnosuchlibxyz.a, /usr/lib/x86_64-linux-gnu/libnosuchlibxyz.a, ...
  pass the path of the archive instead, as ruu add --c=./vendor/libfoo.a

ruu add --c: /usr/lib/x86_64-linux-gnu/libz.a does not export this symbol: not_in_zlib
  the archive defines 106 symbols; 'nm -g --defined-only /usr/lib/x86_64-linux-gnu/libz.a' lists them
```

A shared object is refused rather than half-supported: the llvm backend links archives, and a `.so`
belongs to `ffi::open` at run time (`docs/C_ABI.md`, step 2). `"link"` in `ruu.json` is the list the
build appends to `--link`, so a project that has run the command builds with no flags at all.
