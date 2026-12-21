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
    npm i -g --prefix /tmp/prefix ./ruu-lang-<version>.tgz
    cd /tmp && PATH=/tmp/prefix/bin:$PATH ruu run fib.ruu

`crypto/` is in `files` because `std/` imports it. Removing it from `files` produces a
package that installs and then fails at import time. The CI workflow runs this smoke test
on every push.

## Sending a change

Open a pull request that says what broke, what you changed and how you tested it. Paste the
commands you ran. If a claim in the README is now wrong, fix the README in the same pull
request; the documentation is part of the change.

### Stage by path, never `git add -A`

`git add -A` stages everything in the working tree: files a tool wrote while you were working, and
files that belong to a branch you are not on. That has contaminated two pull requests here. Stage the
paths you changed, and read `git status` before you commit. An unexpected untracked file is a
question about where it came from, not something to sweep into the commit.

### Build the file you unioned

When a merge conflicts in a `.ruu` file and the resolution is a union - both sides' blocks kept, side
by side in one scope - the file must be BUILT as part of resolving it, before the merge is pushed.

The suites that cover the modules the file uses are not enough. On #274 the merge of current main
into the Arabic block work passed four suites: `arabic_classes` 4/4, `gsub_tags` 2/2, the kitfont
sentinel derived and discriminating, `arabic_hb` 0 of 361 strings different. None of them builds
`examples/android-arabic/main.ruu`, and that file did not compile - the union put main's canvas block
and the branch's control block in one function, both opening with `var cc = gfx::new_canvas(1080,
400)`, and the compiler answered `E0102: 'cc' is already declared in this scope` at main.ruu:264.

A union is exactly where two blocks that each compiled end up in one scope, so it is where a green
over the suites is most likely to be green over an absence. Build the file.
