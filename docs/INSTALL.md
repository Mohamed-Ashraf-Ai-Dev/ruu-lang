# Install Ruu

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

This page takes a machine that has never seen Ruu to a working `ruu` command, and then to a program
that runs. Every transcript on it was run on the machine described in the next section; the
versions and paths in them are that machine's.

## What you need

| You want to | You need |
|---|---|
| check, run, test and build `--backend=js` | Node.js 20 or newer, or nothing at all if you use the standalone distribution |
| build `--backend=llvm` or `--backend=wasm` | the same, plus a zig distribution (0.17.1), see [Native and WebAssembly builds](#native-and-webassembly-builds) |
| build an APK | the same as native, plus the vendored C archives (docs/ANDROID_PLATFORM.md) |
| build a program that uses `sql::` | the same as native, plus that archive built once: `bash compiler/backend/vendor/sqlite/build.sh` (a build without it refuses and names the script) |

There is no package manager to configure, no build step and no network access at compile time. The
compiler is JavaScript, and `bin/ruu.js` is the whole command line.

What was checked here: Linux x86_64, Node.js 22.23.5, zig 0.17.1. macOS and Windows are untested
in this tree (docs/STABILITY.md says why, and what would have to change).

Node.js 20 is supported and was measured working on this page's commands (20.19.5: `--version`,
`run`, `test`, `--backend=js`), but the battery runs 22 only, so nothing in CI would catch a
regression on 20.

## Path 1: the standalone distribution (no Node.js needed)

A standalone tarball carries its own Node.js runtime, the `ruu` package, and a launcher. Nothing
is installed system-wide.

The release workflow attaches one per platform to a GitHub release, as
`ruu-lang-<version>-<platform>.tar.gz` with a `SHA256SUMS.txt` beside it. Check what a release
actually carries before you quote a download: the
[v1.0.3 release](https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang/releases/tag/v1.0.3) carries
`ruu-lang-1.0.3-linux-x64.tar.gz`, `-linux-arm64`, `-darwin-x64`, `-darwin-arm64` and `-win-x64`,
and the `v1.0.0` tag carries no platform tarball. To build a standalone tarball from a checkout
instead:

```sh
git clone --branch v1.0.3 https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang
cd ruu-lang
node tools/dist.mjs --platforms=linux-x64 --out=dist
```

```console needs=checkout,toolchain,network
$ node tools/dist.mjs --platforms=linux-x64 --out=dist
...
$ echo $?
0
```

The two lines that build prints name the artefact, its size and the directory it wrote to. The size
depends on the machine and the directory on where the checkout sits, so both lines are elided above
with `...`; what the session checks is that the build runs and exits 0.

`--platforms` takes `linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`, `win-x64`, or
`all`. Each Node.js distribution it downloads is checked against the `SHASUMS256.txt` published
next to it on nodejs.org before it is unpacked.

Then unpack it and check it, from the directory that holds both files:

```sh
cd dist
sha256sum -c SHA256SUMS.txt
tar xzf ruu-lang-*-linux-x64.tar.gz
cd ruu-lang-*-linux-x64
bin/ruu --version
bin/ruu run lib/examples/fib.ruu
```

```console needs=checkout,dist
$ cd dist && sha256sum -c SHA256SUMS.txt
ruu-lang-1.0.3-linux-x64.tar.gz: OK
$ cd dist && tar xzf ruu-lang-*-linux-x64.tar.gz
$ cd dist/ruu-lang-*-linux-x64 && bin/ruu --version
ruu 1.0.3 (build 1.0.0-235a777)
$ cd dist/ruu-lang-*-linux-x64 && bin/ruu run lib/examples/fib.ruu
55
2880067194370816120
```

That run had no `node` on `PATH` at all (`env -i PATH=/nonexistent HOME=/tmp bin/ruu ...`): the
launcher runs the runtime in `runtime/`, so nothing else has to be installed. Put `bin/` on your
`PATH` if you want `ruu` on its own:

```sh
export PATH="$PWD/bin:$PATH"
ruu --version
```

The layout of that directory, from `INSTALL.txt` inside it:

```text
bin/ruu, bin/ruu.cmd   launchers (use the one your shell understands)
runtime/               the Node.js runtime the launchers run (nothing is installed system-wide)
lib/                   the ruu package: the compiler, the standard library, docs and examples
```

## Path 2: from a checkout (Node.js only)

This is the shortest path if you already have Node.js 20 or newer, and it is the one to use if you
want to read or change the compiler.

```sh
git clone --branch v1.0.3 https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang
cd ruu-lang
node bin/ruu.js --version
node bin/ruu.js run examples/fib.ruu
node bin/ruu.js test examples/shapes.ruu
node bin/ruu.js build examples/fib.ruu --out=build
node build/program.mjs
```

```console needs=checkout
$ node bin/ruu.js --version
ruu 1.0.3 (build 1.0.0-235a777)
$ node bin/ruu.js run examples/fib.ruu
55
2880067194370816120
$ node bin/ruu.js test examples/shapes.ruu
ok   test_areas
1 passed, 0 failed
$ node bin/ruu.js build examples/fib.ruu --out=build
wrote build/program.mjs
wrote build/ruu-runtime.mjs
program.mjs imports ./ruu-runtime.mjs from the same directory
run it with: node build/program.mjs
$ node build/program.mjs
55
2880067194370816120
```

`node bin/ruu.js` and an installed `ruu` are the same program; use whichever is shorter for you.

## Path 3: install the package tarball

The package is `private` in `package.json`, so `npm publish` refuses to run on it and there is
nothing to download from the npm registry. You can still pack and install it locally, which is
what a checkout gives you with one more step:

```sh
cd ruu-lang
npm pack --pack-destination /tmp/pk
npm i -g --prefix /tmp/prefix /tmp/pk/ruu-lang-1.0.3.tgz
cd /tmp && PATH="/tmp/prefix/bin:$PATH" ruu --version
```

```console needs=checkout
$ mkdir -p /tmp/pk
$ npm pack --pack-destination /tmp/pk >/dev/null 2>&1
$ echo $?
0
$ test -f /tmp/pk/ruu-lang-1.0.3.tgz && echo packed
packed
$ npm i -g --prefix /tmp/prefix /tmp/pk/ruu-lang-1.0.3.tgz
...
$ echo $?
0
$ cd /tmp && PATH="/tmp/prefix/bin:$PATH" ruu --version
ruu 1.0.3 (build ...)
$ cd /tmp && PATH="/tmp/prefix/bin:$PATH" ruu run /tmp/prefix/lib/node_modules/ruu-lang/examples/fib.ruu
55
2880067194370816120
```

This block is executed rather than illustrated, which is the point of it: `npm pack` runs in the tree,
the install names the file the page says it wrote, and the version line comes from the installed copy.
If the page ever names a tarball npm does not write, the install fails with ENOENT naming the file, on
the pull request that changed the version, instead of surviving three releases. npm's notices vary by npm version and by log level, so the block does not quote them: it asserts the
file npm wrote under the exact name the install uses, and the `ruu <version> (build ...)` line is
pinned. The destination directory has to exist - npm does not create it, and `npm pack` exits
non-zero with ENOENT when it is missing, which is why the block makes it first. Each `$` line is its own shell, which is why `PATH` is set
on the command rather than exported above it.

The package is self-locating: the standard library, the docs and the examples are found next to
the installed `lib/`, not next to your working directory, which is why `ruu` works from `/tmp`.
`npm rm -g --prefix /tmp/prefix ruu-lang` removes it again.

## Native and WebAssembly builds

`--backend=llvm` and `--backend=wasm` compile through the `clang`, `zig cc` and `wasm-ld` inside a
zig distribution. One download, no package manager:

```sh
mkdir -p /tmp/tc && cd /tmp/tc
curl -sLO https://ziglang.org/download/0.17.1/zig-x86_64-linux-0.17.1.tar.xz
tar xf zig-x86_64-linux-0.17.1.tar.xz
./zig-x86_64-linux-0.17.1/zig version
```

```console illustrative
$ ./zig-x86_64-linux-0.17.1/zig version
0.17.1
```

The compiler looks for zig in this order, and stops at the first one that runs:

1. `$RUU_ZIG`, when it is set;
2. every directory on `PATH`, as `<dir>/zig` (and `<dir>/zig.exe` on Windows);
3. `<repo>/zig/zig` in a checkout, or `<install>/zig/zig` in a standalone distribution (that is,
   a zig distribution unpacked next to `lib/`, or next to the unpacked `zig/` directory itself).

There is no other fallback: a zig distribution unpacked at `/tmp/tc/zig-x86_64-linux-0.17.1/` is
found only if you point `RUU_ZIG` at it or put it on `PATH`. Point at it:

```sh
export RUU_ZIG=/tmp/tc/zig-x86_64-linux-0.17.1/zig
node bin/ruu.js backends
```

```console needs=checkout,toolchain
$ node bin/ruu.js backends
interpreted  works              ready
             target: the IR, executed in this process
             Interprets the optimized IR. Covers every construct the front end accepts.
js           works              ready
             target: a standalone JavaScript program for node
             Compiles to JavaScript you can run with node, for a documented subset of the language.
llvm         works              ready
             target: a native executable for this machine, through LLVM IR and zig cc
             Compiles to LLVM IR and links a native binary with zig cc, for a documented subset of the language.
wasm         works              ready
             target: a WebAssembly module (wasm32-wasi) plus a node harness that runs it
             Compiles to WebAssembly through the llvm backend's lowering; runs on node:wasi.
```

Without zig the same command reports the two native backends honestly rather than failing:

```console needs=checkout
$ node bin/ruu.js backends
interpreted  works              ready
             target: the IR, executed in this process
             Interprets the optimized IR. Covers every construct the front end accepts.
js           works              ready
             target: a standalone JavaScript program for node
             Compiles to JavaScript you can run with node, for a documented subset of the language.
llvm         works              unavailable: zig cc not found (set RUU_ZIG, put zig on the PATH, or see docs/BACKENDS.md for the download)
             target: a native executable for this machine, through LLVM IR and zig cc
             Compiles to LLVM IR and links a native binary with zig cc, for a documented subset of the language.
wasm         works              unavailable: zig cc not found (set RUU_ZIG, put zig on the PATH, or see docs/BACKENDS.md for the download)
             target: a WebAssembly module (wasm32-wasi) plus a node harness that runs it
             Compiles to WebAssembly through the llvm backend's lowering; runs on node:wasi.
```

Then a native binary and a WebAssembly module:

```sh
node bin/ruu.js build examples/fib.ruu --backend=llvm --out=native
./native/program
node bin/ruu.js build examples/fib.ruu --backend=wasm --out=wasm
node wasm/program.mjs
```

```console needs=checkout,toolchain,fresh-cache
$ node bin/ruu.js build examples/fib.ruu --backend=llvm --out=native
ruu: compiling the runtime for this build (first build with these flags, cache ...)
wrote native/program.ll
wrote native/program.o
wrote native/program
program is a native executable for this machine; program.ll is the LLVM IR it was built from
run it with: native/program
$ ./native/program
55
2880067194370816120
$ node bin/ruu.js build examples/fib.ruu --backend=wasm --out=wasm
wrote wasm/program.ll
wrote wasm/program.wasm
wrote wasm/program.mjs
program.mjs runs program.wasm on node:wasi (node 20+); stdout, stderr and the exit code pass through
run it with: node wasm/program.mjs
$ node wasm/program.mjs
55
2880067194370816120
```

The first native build on a machine compiles the runtime and says so on stderr; the name after
`cache` is a hash of the build's flags, the zig version and the runtime sources, so it is elided
above. A later build finds that cache and prints only the `wrote` lines.

Those two builds took 0.4 s and 2.9 s on the machine this page was checked on.

## Check the installation

Four commands, four answers. If they all behave, the installation is good:

| Command | What it proves |
|---|---|
| `ruu --version` | the launcher, the package and the runtime agree: `ruu 1.0.3 (build 1.0.0-235a777)` |
| `ruu run lib/examples/fib.ruu` | the front end, the IR, the optimizer and the interpreter work |
| `ruu build lib/examples/fib.ruu --out=out && node out/program.mjs` | the js backend works and produces a program that runs on its own |
| `ruu backends` | which backends this machine can actually run, and why the others cannot |

## Troubleshooting

| Message | What it means | Fix |
|---|---|---|
| `unavailable: zig cc not found (set RUU_ZIG, put zig on the PATH, or see docs/BACKENDS.md for the download)` | no zig was found, so `llvm` and `wasm` cannot assemble anything. Nothing else is affected | set `RUU_ZIG`, or put zig on `PATH` |
| `RUU_ZIG is set to '<path>', and no zig ran there: fix that path, put zig on the PATH, or see docs/BACKENDS.md for the download` | `$RUU_ZIG` names something that is not a working zig binary | point it at `.../zig-<platform>/zig`, not at the directory |
| `ruu: unknown option --nope` and exit status 2 | the command line was wrong, not the program | see `ruu` with no arguments for the flag list |
| `<path>: error[E-MAIN]: program has no 'main' function` | `run`, `test` and `build` need an entry point; `check` does not | add `fn main() { }`, or run `check` instead |
| `<path>:0:0: error[E0401]: cannot read module file <path>: ENOENT` | the path given to `ruu` does not exist, or an `import` names a file that is not there. `0:0` is the position the CLI prints when the file could not be read at all | fix the path; imports are looked for in the entry file's directory and then in the project's module roots, never next to the importing file (docs/SPEC.md S7.2) |
| `npm error code EACCES` on `npm i -g` | a global prefix you cannot write to | use `--prefix` somewhere you own, as in path 3 |

## What an installation does not include

No editor extension, no debugger, no package registry, and no incremental compilation: every
`check`, `run` and `build` re-reads and re-checks the whole program. `ruu lsp` is a language server
an editor can be pointed at. docs/STABILITY.md is the full list of what is missing and what is
experimental, and it is the page to read before you rely on a feature.
