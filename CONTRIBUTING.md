# Contributing to Ruu

Ruu is a compiler written in JavaScript. It has no build step, no dependencies and no
transpiler: the files under `compiler/`, `std/`, `crypto/` and `bin/` are the source, and
`node bin/ruu.js` runs them directly.

## Get set up

    git clone https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang
    cd ruu-lang
    node --version        # 20 or newer
    npm test

For the full suite, put a zig toolchain on the `PATH`. The `llvm` backend drives the
`clang` inside a zig distribution, and the native and wasm tests need it:

    cd /tmp && mkdir -p zig && cd zig
    curl -fsSL -o zig.tar.xz https://ziglang.org/download/0.17.1/zig-x86_64-linux-0.17.1.tar.xz
    tar -xf zig.tar.xz --strip-components=1
    export PATH=/tmp/zig:$PATH

`RUU_ZIG=/path/to/zig` works too. Without a toolchain the llvm and wasm tests skip, or
fail where they assert a build (docs/STABILITY.md); with one, the whole suite passes.
`docs/BACKENDS.md` has the details.

Past zig, several suites need something a bare machine does not have. Each skips with a reason
when it is absent (a missing zig is the exception: it fails its lanes instead of skipping). To
run them all:

- the vendored C archives that `text::`, `sql::`, `img::` and `net::https_*` link. The tree
  carries their sources, not the archives; build them with the zig above:

      cd compiler/backend/vendor
      export RUU_ZIG=/tmp/zig/zig RUU_VENDOR_HOST_ONLY=1
      ( cd bearssl && sh build.sh "$RUU_ZIG" x86_64-linux-gnu libbearssl-host.a )
      for d in freetype harfbuzz sheenbidi text sqlite; do ( cd "$d" && sh build.sh ); done
      ( cd stb && sh build.sh "$RUU_ZIG" x86_64-linux-gnu libstb-host.a )

- the two reference faces `tests/fallback_cases.test.js` compares against, as
  `DejaVuSans.ttf` and `NotoSansCJK-Regular.ttc` in `/tmp/realfont` (Ubuntu's
  `fonts-dejavu-core` and `fonts-noto-cjk`), which is where the release workflow puts them;
- a Java compiler for the bridge suites, `javac` or an ECJ jar in `RUU_ECJ`, and
  `RUU_JVM_LIB` pointing at a `libjvm.so` for `tests/bridge_host.test.js`;
- a Chrome binary for the browser suites.

A skip is not a pass in CI: `tools/skip-gate.mjs` fails a lane for any skip whose reason
`tests/skip-allowlist.txt` does not carry.

## Where things live

    bin/ruu.js                 the CLI: argument parsing and the seventeen commands
    compiler/lexer/            tokens and the lexer
    compiler/parser/           the parser and AST
    compiler/semantic/         the type checker, ownership pass, std signatures
    compiler/ir/               lowering, the optimizer, IR printing, the IR runner
    compiler/backend/          interpreted, js, llvm and the runtime they share
    compiler/format/           the formatter behind `ruu fmt`
    compiler/audit/            the checks behind `ruu audit`
    std/                       the standard library, registered in std/registry.js
    crypto/                    the reference cryptographic primitives
    examples/                  the example programs, used as test material
    tests/                     node:test suites
    docs/                      grammar, types, architecture, standard library, backends, crypto

## Rules the code keeps

- **The interpreter is the semantic reference.** Every backend is tested by running the
  same program both ways and comparing stdout and exit status. A backend that cannot
  compile a construct must refuse it with a located `E-BACKEND` diagnostic. Approximating
  is a bug.
- **Diagnostics carry a code.** `E0200` for types, `E07xx` for ownership, `E-BACKEND` for a
  backend refusal, and so on. A new check gets a code, a message and a test.
- **No dependencies.** `package.json` has no `dependencies` or `devDependencies`, and adding
  one needs a conversation first.
- **`std/` is loaded relative to the package, never the working directory.** Imports in
  `compiler/` and `std/` resolve through `import.meta.url`, so `ruu` works from any
  directory once installed. Do not introduce `process.cwd()` into a module path.

## Tests

    npm test                              # the whole suite
    node --test tests/lexer.test.js       # one file
    node --test --test-name-pattern=Vec   # one test

Add a test with every behaviour change. For a compiler bug, the test should fail on the
code before your fix. `tests/` is the only place that may import from `compiler/` directly;
everything else goes through the CLI.

## Style

- ES modules, two-space indent, single quotes, semicolons.
- Comments explain why, not what. The tree is already written this way; match it.
- Keep a public behaviour change out of a refactor commit.

## Packaging

`npm pack` must keep working, and the tarball must be installable on its own:

    npm pack
    npm i -g --prefix /tmp/prefix ./ruu-lang-1.0.0.tgz
    cd /tmp && PATH=/tmp/prefix/bin:$PATH ruu run fib.ruu

`crypto/` is in `files` because `std/` imports it. Removing it from `files` produces a
package that installs and then fails at import time. The CI workflow runs this smoke test
on every push.

## Sending a change

Open a pull request that says what broke, what you changed and how you tested it. Paste the
commands you ran. If a claim in the README is now wrong, fix the README in the same pull
request; the documentation is part of the change.
