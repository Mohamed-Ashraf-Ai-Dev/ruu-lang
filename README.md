# Ruu

Ruu is an independent programming language created by Mohamed Ashraf.
https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

Ruu is statically typed, checks ownership and borrows before it runs anything, compiles
through its own IR and an optimizer, and runs on a reference interpreter that enforces
checked arithmetic, bounds, contracts and invariants. The compiler is written in JavaScript
and runs on Node.js 20 or newer.

New here? [Build a program in Ruu](docs/TUTORIAL.md) - one program from a printed line to a working
report over a file, run on the interpreter and built with the native backend; every program on the
page was run to produce the output printed under it, and `tests/tutorial_llvm.test.js` compares the
interpreter and the native build on every step.

## Install

Ruu is distributed from this repository, not from the npm registry. The standalone tarball needs
nothing installed: no Node.js, no npm. It carries its own Node.js runtime. The
[latest release](https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang/releases/latest) attaches one
per platform - `ruu-lang-<version>-linux-x64.tar.gz`, `-linux-arm64`, `-darwin-x64`,
`-darwin-arm64` and `-win-x64` - with `SHA256SUMS.txt` beside them, and `node
tools/dist.mjs --platforms=linux-x64 --out=dist` builds the same tarball from a checkout. Unpack
it anywhere and call its `bin/ruu`, or put that `bin/` on your PATH. **[docs/INSTALL.md](docs/INSTALL.md)
is the installation page**: all three paths, the zig setup that `--backend=llvm` and
`--backend=wasm` need, and the messages a broken install prints.

    $ tar -xzf ruu-lang-<version>-linux-x64.tar.gz
    $ ruu-lang-<version>-linux-x64/bin/ruu --version
    ruu <version> (build <version>-<short sha>)

The battery runs Node.js 22, which is what every CI job pins. Node.js 20 is supported and was
measured working for `check`, `run`, `test` and `--backend=js` (20.19.5), but no job runs it, so a
regression there would not be caught before a release.

The battery runs Node.js 22, which is what every CI job pins. Node.js 20 is supported and was
measured working for `check`, `run`, `test` and `--backend=js` (20.19.5), but no job runs it, so a
regression there would not be caught before a release.

On a machine that already has Node.js 20 or newer, the package tarball works too. Build it with
`npm pack` and install it into a prefix you own: `npm i -g` without `--prefix` writes to the system
prefix and fails with `EACCES` unless you are root.

    $ npm pack
    $ npm i -g --prefix "$HOME/.local" ./ruu-lang-<version>.tgz
    $ export PATH="$HOME/.local/bin:$PATH"
    $ ruu --version
    ruu <version> (build <version>-<short sha>)

Either way `ruu` is the only executable, and it works from any directory once installed: the
standard library, the examples and the docs are found relative to the installed package, not to
your working directory. The package is marked `private`, so `npm publish` refuses to run on it.

If `ruu` is not on your PATH after an install, the prefix is not on it either: `npm config get
prefix` prints the prefix and `<prefix>/bin` is the directory to add - which is what the `export`
line above does for `$HOME/.local`.

From a checkout of this repository, with nothing installed at all and the same command the tests
run:

    $ git clone https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang && cd ruu-lang
    $ node bin/ruu.js --version
    ruu <version> (build <version>-<short sha>)

To check the package tarball yourself the way the release workflow does before it attaches one:

    $ npm pack
    $ npm i -g --prefix /tmp/prefix ./ruu-lang-<version>.tgz
    $ cd /tmp && PATH=/tmp/prefix/bin:$PATH ruu --version
    ruu <version> (build <version>-<short sha>)

What ships in the package is `bin/`, `compiler/`, `std/`, `crypto/`, `examples/`, `docs/`,
`engine/`, `README.md`, `CONTRIBUTING.md`, `LICENSE` and `CHANGELOG.md`. `crypto/` is in there because `std/` imports it;
the examples are in there so `ruu run` has something to run on day one:

    $ ls /tmp/prefix/lib/node_modules/ruu-lang/examples
    bank.ruu  fib.ruu  hash_tool.ruu  interest.ruu  ...

`ruu build --backend=llvm` and `ruu build --backend=wasm` are the only commands that need
more than node: both drive the `clang` inside a zig distribution, found through `$RUU_ZIG` or
the `PATH`. The download is one archive from https://ziglang.org/download/ - 0.17.1, the version
this tree is tested with, at `https://ziglang.org/download/0.17.1/zig-x86_64-linux-0.17.1.tar.xz`
for Linux x86_64 and a matching archive beside it for the other platforms - and
[docs/INSTALL.md](docs/INSTALL.md#native-and-webassembly-builds) walks the unpack and the
`RUU_ZIG` setting. `ruu backends` says whether each backend can run here. The `interpreted` and
`js` backends need nothing but node.

## Try it in five minutes

Create a file named `hello.ruu`:

    fn greet(name: string) -> string {
      return "hello, " + name;
    }

    fn test_greet() {
      assert greet("world") == "hello, world", "greeting";
    }

    fn main() {
      print(greet("world"));
    }

Then check it, run it, test it, compile it to JavaScript and clean up:

    $ ruu check hello.ruu
    $ ruu run hello.ruu
    hello, world
    $ ruu test hello.ruu
    ok   test_greet
    1 passed, 0 failed
    $ ruu build hello.ruu --out=build
    wrote build/program.mjs
    wrote build/ruu-runtime.mjs
    program.mjs imports ./ruu-runtime.mjs from the same directory
    run it with: node build/program.mjs
    $ node build/program.mjs
    hello, world
    $ ruu clean
    removed build

Working from a checkout instead of an install, write `node bin/ruu.js` wherever this README
says `ruu`; the output is the same.

`check` prints nothing and exits 0 when a program is clean; a diagnostic looks like this,
and exits 1. Paths are printed resolved, so the line names the file it actually read:

    $ ruu check bad.ruu
    /tmp/fivemin/bad.ruu:2:18: error[E0200]: expected int32, found string

`run` executes the optimized IR, not the raw AST, so the optimizer is on the path of every
program you run. `--emit-ir` prints the optimized IR, `--emit-ir=raw` prints it before
optimization. `build` writes a standalone JavaScript program that imports only its own
runtime file; it does not need the compiler to run.

## What works today

| Part | Status |
|---|---|
| Lexer, parser, AST | working, tested |
| Type checker (inference, no implicit conversions, decimal/money rules, secret rules, exhaustive match, contracts, invariants) | working, tested |
| Ownership and borrow checking (moves, double moves, borrow conflicts, returned references) | working, tested, E07xx diagnostics |
| Generics (functions, structs, enums, `impl<T>`, bounds, inference by monomorphization) | working, tested |
| Traits, default trait methods, generic methods, `&dyn` trait objects | working, tested |
| Closures, `?` and `?.`, `atomic`, `shield` | working, tested |
| IR, optimizer (constant folding, constant propagation, dead code elimination, branch folding) | working, tested |
| Backends: `interpreted` (every construct), `js` (a wide subset, standalone JavaScript), `llvm` (a narrower subset, native executables through `zig cc`, with `--target` for android, windows, aarch64 and armv7) and `wasm` (the same subset, a wasm32-wasi module) | working, tested |
| CLI: `check`, `run`, `test`, `build`, `add`, `remove`, `lock`, `verify`, `tree`, `cache`, `backends`, `fmt`, `audit`, `clean`, `lsp`, `site`, `keygen`, `--version` | working |
| Standard library `std/` | callable from Ruu source, tested from Ruu source and from JavaScript |
| Modules and imports (`import lib.util;` resolves `lib/util.ruu` or `lib/util/mod.ruu`) | working, tested |
| Packages: `ruu.json`, `ruu add` for path, git and registry sources, vendored `deps/`, `ruu.lock` with integrity hashes | working, tested; exact versions only, no ranges (docs/PACKAGES.md) |
| `crypto::*` and `shield` (secret copy rules, wipe on scope exit, `reveal` only in `unsafe`) | working, tested (docs/STDLIB.md) |
| Cryptography in JS (SHA-2, SHA-3, BLAKE2b, HMAC, HKDF, Argon2id, ChaCha20-Poly1305, AES-256-GCM, Ed25519, `seal`) | working, known-answer and differential tests; NOT constant-time (see docs/CRYPTO.md) |
| Examples in `examples/` | all run on the interpreter, compile to JavaScript, and lower on the llvm and wasm backends; the recorded cross-backend run in `conformance/MATRIX.md` built and ran all 18 of them natively and on wasm |

Two commands are narrower than their names suggest, so here is what they really do:

- `ruu fmt` fixes indentation, trailing whitespace, blank-line runs and the final newline. It
  never re-spaces an expression or reflows a line, so it cannot change what a program means.
  `--check` reports instead of writing, and exits 1 if the file would change.
- `ruu audit` runs the safety checks a reviewer would ask for after the program compiles:
  `unsafe` blocks, `crypto::reveal` outside `unsafe`, secrets handed to `print`/`to_string`,
  narrowing integer casts, `old()` outside `ensure`, and assertions on literals. It prints a
  finding per line and a count.

`ruu test` runs every `fn test_*()` in a program and prints one line per test plus a total.
`ruu backends` lists each backend, its target and whether it can run here.

## The standard library

`std/` holds the standard library - core, collections, math, string, io, os, filesystem, network, reflect, time,
json, binary, testing and wasm - and Ruu source can call all of it:

    fn parse_amounts(lines: &Vec<string>) -> Result<int64> {
      var total: int64 = 0;
      for line in lines {
        let n = string::parse_int(line)?;
        total = total + n;
      }
      return Result::Ok(total);
    }

    fn main() {
      var lines: Vec<string> = Vec::new();
      lines.push("12");
      lines.push("30");
      match parse_amounts(&lines) {
        Ok(sum) => { print("total " + to_string(sum)); }
        Err(e) => { print(e.code + ": " + e.message); }
      }
    }

which prints `total 42`. Functions that can fail return `Result`, and a `match` on one can
name its arms `Ok(v)` and `Err(e)` without the `Result::` prefix, as above. `?` propagates
the error. Read-only collection functions take `&Vec<T>` and a place is borrowed for you, so
`collections::len(&v)` and `collections::len(v)` both work and the vector is still usable
afterwards. docs/STDLIB.md has the full list, the error codes and the rounding rules.

`fs::` functions are confined to the directory you run the program from, not the directory the
program lives in: `ruu run ~/apps/thing/main.ruu` from your home gives `fs::` your home, so a
path next to the program is not found. That is deliberate - it is what a built artifact does,
and it makes a program behave the same from source and from a shipped binary - but run it from
the directory you want it to see (`--fs-root=program` asks for the program's own directory).
`--fs-root=<dir>` allows another directory
and `--fs-open` allows the whole filesystem. A built program is confined the same way,
but to the working directory it is started in (or the `--fs-root` baked in at build time):
`..` cannot climb out and an absolute path outside that root is refused.

`net::http_get` and `net::http_post` are a plain `http://` client that reaches no host unless the run
names it with `--net-allow=host[,host]`; `https://` is refused. See `docs/STDLIB.md`.
`os::args` and `os::env` are denied the same way unless the run says `--cap=args` or `--cap=env`.

## Packages

A package is a directory with a `ruu.json` that names it, its exact version, its entry file
and its dependencies. `ruu add` resolves the graph, vendors every package into `deps/` and
writes a `ruu.lock` that records each tree's integrity hash:

    $ ruu add ../util
    added util@1.0.0 -> deps/util
    wrote ruu.json and ruu.lock (1 package in the graph)
    $ ruu run main.ruu
    42

Dependencies come from a local path, a git repository at an exact `rev`, or a plain HTTP
registry tree. Three things are deliberately missing: version ranges (a range such as
`^1.0.0` is refused rather than nearest-matched, because every module is linked into one flat
namespace and two versions of one name cannot both load), `ruu update`, and a separate
`ruu install` (restoring `deps/` from the lock is part of `run`, `build`, `check` and `test`).
docs/PACKAGES.md has the whole contract, including the `E-PKG-` diagnostics.

## Native builds, Android, and C libraries

`ruu build --backend=llvm` writes a native executable, `--backend=wasm` a wasm32-wasi module,
and `--target=` cross-builds for `aarch64-linux-android`, `x86_64-windows`, `aarch64-linux`,
`armv7-linux`, `x86_64-linux`, `x86_64-macos` and `aarch64-macos`. All of them need the zig
toolchain described above; `ruu backends` says whether it was found.

An Android app is one command. No Android SDK, no NDK, no Java and no Gradle: the APK and AAB
assembly, the signing and the protobuf manifest encoder are in this repository.

    $ ruu build android examples/android-project/main.ruu \
        --package=dev.ruu.sample --name=RuuSample --type=debug-apk --out=build

`--type` is `debug-apk`, `release-apk` or `release-aab`; running `ruu build android` with no
file prints the full flag list (`--icon`, `--permission`, `--version-code`, `--version-name`,
`--net-allow`, `--link`, `--keystore`, `--key-alias`, `--full-bleed`, `--report-gate`,
`--no-fullscreen`). It needs zig. Status,
stated plainly: the debug APK and the release AAB were built and structurally checked (APK: v2
signature, dex, arm64 `.so`; AAB: protobuf `AndroidManifest.xml`, `BundleConfig.pb`, `base/`
layout, v1 JAR signature). The AAB has not been through Google's bundletool, and neither has
been run on a phone.

A static C library is called with an `extern "C"` declaration and `--link`:

    extern "C" fn mylib_add(a: int32, b: int32) -> int32;

    fn main() {
      unsafe { print("{mylib_add(40, 2)}"); }
    }

    $ ruu build prog.ruu --backend=llvm --link=/path/libmylib.a --out=build

The call has to sit in an `unsafe` block: the checker refuses it anywhere else (E0310), and
`ruu run` refuses it at run time with a located `[extern]` trap that names the llvm backend
and `--link`. docs/C_ABI.md has the argument and return rules, including how a `string`
crosses the boundary. The standard library's own C dependencies - BearSSL for `net::https_*`,
SQLite for `sql::`, FreeType with HarfBuzz and SheenBidi for `text::`, stb for `img::`, miniz
for `zip::` (gzip, zlib, deflate and zip archives) and PCRE2 for `regex::` - are vendored under
`compiler/backend/vendor/` as sources; each directory's `build.sh` builds its archive through
zig cc, and the archives themselves are not in the tree. miniz and PCRE2 are the two that also
build for wasm32-wasi, so those two capabilities are the same C on the host, on the phone and in
a browser.

## Examples and tests

From a checkout, where `examples/` and `tests/` sit next to the source:

    node bin/ruu.js run examples/interest.ruu
    node bin/ruu.js run examples/ledger.ruu
    node bin/ruu.js test examples/shapes.ruu
    node bin/ruu.js build examples/fib.ruu --out=build
    node --test tests/*.test.js
    node conformance/run.js

`conformance/run.js` runs every program in `conformance/programs/`, and the examples, on every
backend and compares stdout, exit code, trap message and trap position, then rewrites
`conformance/MATRIX.md`. It exits 1 on any mismatch, so a backend that quietly disagrees fails
the run instead of shipping. `npm run conformance` is the same thing.

From an install, the same programs are in the package:

    ruu run /tmp/prefix/lib/node_modules/ruu-lang/examples/ledger.ruu

The last line of `examples/bank.ruu` and `examples/shapes2.ruu` breaks a struct invariant on
purpose; those two programs exit 1 with a `[contract]` error, which is the point of the
example. They still compile to JavaScript, and the compiled program reports the same violation at the
same file, line and column.

Every example compiles with the `js` backend and produces the same stdout, exit status
and trap position as `ruu run`, byte for byte, with no exceptions. `hash_tool` draws a random
secret but never prints it: its HMAC key is a published test vector and the random one is shown
only through the length of the tag it produces, so an example stays comparable between runs and
between backends. The built program is two files and runs on node 20 or newer
with nothing installed; the only host modules it uses are `node:crypto`, `node:fs` and
`node:path`, all of which ship with node. It accepts structs, enums, `match` on every pattern
shape, tuples, fixed arrays, decimals and money, floats, `Vec`, references, closures and what
they capture, contracts with `old()`, invariants, `atomic`, `unsafe`, trait objects by value or
by reference, and the `core`, `crypto`, `string::`, `collections::`, `math::`, `binary::`,
`json::`, `io::`, `fs::`, `time::` and `testing::` natives. Where it cannot compile something
exactly it refuses it with a located `E-BACKEND` error naming the construct, rather than
approximating it; a match guard that reads the names its own pattern bound compiles like any
other guard.

## Known limits

`llvm` and `wasm` share one lowering, and it is much wider than "a narrow subset" was when
this page first said so. On this tree both lower every program in `examples/` (18) and in
`conformance/programs/` (224): integers up to 128 bits with checked arithmetic, `float32` and
`float64` with the interpreter's semantics, `bool`, `string`, structs by value with their
invariants, enums with payloads, `match` on every pattern shape, tuples, fixed arrays, `Vec`,
references, optional types, `?` on a `Result` and a `Result` whose payload is a user enum,
closures and what they capture, trait objects by value and by reference, contracts,
`unsafe`/`atomic`, and the std natives `docs/BACKENDS.md` lists (`string::to_upper` and
`string::to_lower` among them, through case tables generated from the JavaScript engine).
That is a lowering check, run here without a zig toolchain: `ruu build --backend=llvm` still
needs zig to assemble and link, so treat the native and wasm artifacts as build-verified on a
machine that has it (the run recorded in `conformance/MATRIX.md` had 0 refusals).

What is still refused, with a located `E-BACKEND` instead of an approximation: a `Vec` or
fixed array of `int128`, `core::clone` of an optional that holds an aggregate, a closure that
captures a shielded local, `os::exit` on the Android target, and any std call the backend has
no lowering for. A generic function used as a value is refused earlier, by the checker
(E0100), so it never reaches a backend. `docs/BACKENDS.md` has the full list.

The native and wasm runtimes free the allocation shapes the leak check covers. On native, a
`Vec<int>` local, a grown `Vec<int>`, a concat string, a `Vec<string>` push, a struct holding a
string, a closure capturing a `Vec` and a `move` closure capturing a `Vec` all cost about nothing
per iteration at 1,000,000 iterations (`tools/leak-check.mjs`). On wasm the same seven shapes
leave the instance's own memory byte-identical at 1,000,000, 4,000,000 and 16,000,000 iterations
(`tests/leak_zero.test.js`, which fails on a single byte of growth). A string passed to a
function is freed too.

All ten shapes the leak check now covers measure zero on both backends. The last two were fixed
on the current tree, measured by core: a `Vec` of `Vec` (nested `Vec<Vec<int32>>`) went from about
223 B per iteration on native and 503,382,016 B of wasm heap at 1,000,000 iterations to 0 and a
flat 33,619,968 B at both sizes, because the inner `Vec`s are freed when the outer one dies; a
`Vec` passed to a closure went from about 112 B native and 234,946,560 B wasm to 0 and flat,
because a closure that only uses the `Vec` through the whitelist takes ownership and frees it on
exit. Not measured yet: a `Vec` passed to a callback or a method the freeing rule does not cover,
and the web page's own allocations on wasm. `docs/STABILITY.md` has the numbers and the method.

Native binaries on Linux are built position-independent (PIE) with RELRO and stripped,
statically linked against musl. That is a hardened link, not a security audit of the generated
code. The Windows `.exe` and the Android `.so` that `--target` produces are built
and inspected, but they have never been run.

Both need a zig toolchain at build time. Without one the tests that execute native and
WebAssembly artifacts cannot run, so `npm test` is red for a missing toolchain rather than for
a regression. `ruu backends` reports the same thing.

## Not implemented yet

- `async`/`await` beyond the int64 gate. The gate works on the interpreter and the `js`
  backend: `async fn` with int64 parameters and result, `async fn main()`, `await` as a `let`
  initializer, a return value or a statement, and structured int64 tasks (docs/CONCURRENCY.md;
  `async fn main() { let v = await work(41); print(to_string(v)); }` prints 42 on both).
  Anything wider is refused by the checker with E0800/E0900 instead of guessed, and native
  llvm, wasm and the browser page refuse async execution.
- A finished native or WebAssembly story. `ruu build --backend=llvm` produces a real
  executable for this machine and, with `--target`, for android, windows, aarch64 and armv7;
  `--backend=wasm` produces a wasm32-wasi module. The Windows `.exe` and the Android `.so`
  have not been run. Both backends now lower the whole conformance set; what they still refuse
  is listed under known limits. See docs/BACKENDS.md.
- Constant-time cryptography: the primitives in `crypto/` are reference implementations, not
  hardened ones; docs/CRYPTO.md states exactly what they do and do not promise.
- `ruu new`/`ruu init`, and version ranges in the package manager (`ruu add` and `ruu.lock`
  exist; versions are exact; see docs/PACKAGES.md). The language server is `ruu lsp`.
- Full taint analysis and capability types: `proof` and `verified` can be declared, passed and
  returned, and nothing more.
- Generic traits, where-clauses, associated types, const generics.
- The `js` backend refuses what it cannot compile exactly, with a located `E-BACKEND` error
  naming the construct, instead of approximating it (for example a range used as a value rather than in a `for`).
  Match guards, including guards that read the names their own pattern bound, trait objects,
  closures and their captures, `?` and `?.`, contracts, `unsafe` and the crypto natives
  compile.
- Chained `?.` does not reach through an optional-valued field. `o?.i?.x` works when `i` is a
  plain field, but when `i: ?Inner` the second `?.` is `error[E0208]: ?Inner has no field 'x'`;
  unwrap in between with `?`, or supply `??` at the end.
## Documentation

| Document | What it is |
| --- | --- |
| [docs/REFERENCE.md](docs/REFERENCE.md) | The reference for what this tree actually implements, from lexical structure to packages, the command line and what each backend refuses. Every program in it was run with `ruu run`, and `tests/reference.test.js` re-runs each one through the interpreter and the `js` backend on every test run, so a block that stops matching its output breaks the build. Where it disagrees with `GRAMMAR.md`, `TYPES.md`, `BACKENDS.md` or `STDLIB.md`, its last section says which one is wrong and why. |
| [docs/TUTORIAL.md](docs/TUTORIAL.md) | One program built in six steps, from a printed line to a command-line report over a file of purchases: `money`, optionals, results, a `Vec`, a borrow and a capability. Every program on the page runs on the interpreter and on the `llvm` backend, and `tests/tutorial_llvm.test.js` fails if the two disagree. |
| [docs/GRAMMAR.md](docs/GRAMMAR.md) | The syntax: tokens, statements, items, patterns. |
| [docs/SYNTAX.md](docs/SYNTAX.md) | The syntax reference: every surface form in one table per category, each refused form with the diagnostic it really prints, and five programs that the docs test compiles and runs. |
| [docs/SPEC.md](docs/SPEC.md) | The language specification: types, ownership and drop rules, modules, errors, concurrency, the FFI boundary. |
| [docs/ownership-claims.md](docs/ownership-claims.md) | Where an ownership fact may come from: the rule, the register of every change that took it from the syntax that wrote it, and the two questions to ask before writing a new claim. |
| [docs/ERRORS.md](docs/ERRORS.md) | Every diagnostic, generated from the compiler's own message table by `tools/gen-errors.mjs` and checked by a test, so a code cannot drift from its message. |
| [docs/INSTALL.md](docs/INSTALL.md) | From a clean machine: the tarball, npm, and the zig toolchain the native backends need. |
| [docs/FFI.md](docs/FFI.md) | Calling C: `extern "C"`, `--link`, the size-header allocator, and what the boundary does and does not check. |
| [docs/COMPILER.md](docs/COMPILER.md) | The compiler's architecture: front end, IR, and each backend with what it supports and what it refuses. |
| [docs/SECURITY.md](docs/SECURITY.md) | The security model: what the runtime guarantees, what the capability policy and the sandbox do and do not protect. |
| [docs/ANDROID.md](docs/ANDROID.md) | Android from a clean machine to an APK: the project, the build, signing, permissions, and which evidence level each claim has. |
| [docs/TYPES.md](docs/TYPES.md) | The type system: inference, ownership, decimals and money, secrets. |
| [docs/STDLIB.md](docs/STDLIB.md) | The standard library module by module, with error codes and rounding rules. |
| [docs/BACKENDS.md](docs/BACKENDS.md) | Each backend: what it produces, what it refuses, cross targets, runtime limits. |
| [docs/PACKAGES.md](docs/PACKAGES.md) | `ruu.json`, `ruu add`, `ruu.lock`: exact versions, vendored `deps/`, the `E-PKG-` diagnostics. |
| [docs/CRYPTO.md](docs/CRYPTO.md) | The primitives in `crypto/` and exactly what they do and do not promise. |
| [docs/AUDIT.md](docs/AUDIT.md) | The checks `ruu audit` runs and what each finding means. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the compiler is put together, pass by pass. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to build, test and send a change. |
