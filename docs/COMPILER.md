# How the compiler is built

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

The compiler is JavaScript running on Node.js 20 or newer: no build step, no native extension, no
network at compile time. `bin/ruu.js` is the command line and `compiler/` is the compiler: 54,598 lines of
JavaScript in 82 files at commit `770d648a`, counted with
`find compiler -name '*.js' -o -name '*.mjs' | grep -v vendor | xargs wc -l`. The number
moves with every landing, so it is stated with the commit it was taken at rather than as a
figure that reads as current for ever. This page says what each part does, what it produces, and
where it stops.

`docs/ARCHITECTURE.md` is the short version; `docs/BACKENDS.md` is the reference for what each
backend accepts and refuses. This page is the map in between.

## The pipeline

Every command that compiles anything runs the same passes in the same order. `ruu check` stops after
the ownership pass; `ruu run` continues to the IR, the optimizer and the interpreter; `ruu build`
continues to a backend.

| Stage | File | Lines | Produces | Stops the build with |
|---|---|---|---|---|
| Lexer | `compiler/lexer/lexer.js`, `tokens.js` | 250 | a token stream | `E0400` |
| Parser | `compiler/parser/parser.js` | 1,037 | an AST (recursive descent) | `E0400` |
| Module loader | `compiler/modules/loader.js` | 440 | one linked program | `E0401`, `E0402`, `E0403`, `E0405` |
| Type checker | `compiler/semantic/checker.js` | 2,926 | a typed AST and an environment | `E01xx`, `E02xx`, `E03xx`, `E05xx`, `E06xx`, `E09xx` |
| Definite assignment | `compiler/semantic/definite-assignment.js` | 107 | the same AST, with reads checked | `E0706` |
| Ownership and borrows | `compiler/semantic/ownership.js` | 1,124 | the same AST, with moves and borrows checked | `E0700`..`E0705`, `E0707` |
| IR lowering | `compiler/ir/lower.js` | 202 | Ruu IR: typed, normalised, every call resolved | — |
| Optimizer | `compiler/ir/optimize.js`, `takes.js` | 751 | Ruu IR, optimized | — |
| Backend | `compiler/backend/` | 30,834 | an artifact | `E-BACKEND` |

The two diagnostic registries live in `compiler/semantic/codes.js` (every `E0xxx`, with its one-line
meaning and its band) and `compiler/package/errors.js` (package errors). `tests/frontend_codes.test.js`
fails if the compiler emits a code that is not declared there or declares one it never emits, which is
why `docs/ERRORS.md` can be generated instead of maintained.

## The front end

The lexer produces tokens with a line and a column, which is what every diagnostic later points at.
Comments are kept as trivia so `ruu fmt` can print them; the parser ignores them.

The parser is recursive descent, one function per construct. A syntax error ends the parse of that
file with a located diagnostic: two syntax errors in one file produce one diagnostic, because
everything after the first is a guess. `docs/GRAMMAR.md` is the grammar it accepts, and
`tests/fuzz_grammar.test.js` mutates programs at the token level to check that the front end always
ends in either a located diagnostic or a clean accept.

The module loader runs before the checker and removes the idea of modules from everything after it:
it reads every imported file, renames each module's items to a qualified name (`lib::util::add`),
rewrites the references that pointed at them, and hands the checker one merged program. Resolution
is the narrow rule in `docs/SPEC.md` §7.2: the entry file's directory, then the declared module
roots, never the importing file's directory. A cycle links rather than hangs because a module already
being loaded is handed back as-is.

The checker does types, generics (by monomorphisation), traits and trait objects, contracts,
`decimal`/`money`, `secret` handling and the unsupported-construct refusal. It is deliberately
conservative in one direction: anything it has no rule for is `E0900` ("construct not supported by
the checker yet") rather than a guess, so a program cannot pass by accident.

The ownership pass runs after the checker on the same AST. It tracks moves, borrows, returned
references and definite assignment, and it has two stated holes (`docs/SPEC.md` §6.6) rather than
silent ones.

## The IR

Ruu IR is a normalised, fully typed core form of the program, not SSA, not three-address code and not
machine code. Compared with the AST it has no `Paren` nodes, every expression keeps its resolved
type, every call names its target (a function instance, a native, a method on a concrete type, or a
builtin), struct literals and enum variants name the type they build, closures carry their capture
list, and loops know what they iterate. A monomorphised instance is its own IR function.

`ruu run --emit-ir` prints the optimized IR and `--emit-ir=raw` prints it before optimization. That
is the whole debugging story for the middle end: there is no IR viewer and no debugger
(`docs/STABILITY.md`).

The optimizer runs in this order, on every function body:

1. constant folding;
2. constant propagation, using the set of places the program assigns;
3. dead-code elimination;
4. folding again, because propagation exposes new constants;
5. block flattening;
6. `markTakes`, which marks a read whose local is dead so the value is handed over instead of
   copied. Every backend reads that mark.

It counts what it did in the object it returns (`folded`, `propagated`, `droppedStatements`,
`droppedBindings`, `branches`, `loops`). Nothing prints those counters today, so a change to the
optimizer is measured by the test suite and the leak check rather than by a number on the command
line. Because `ruu run` interprets the optimized IR, the optimizer is on the path of every program
that runs, not only of compiled ones.

## The interpreter

`compiler/interpreter/interpreter.js` (1,058 lines) executes the optimized IR and is the semantic
ground truth: checked arithmetic, bounds, exact decimals, contracts, invariants and the rollback
behaviour of `atomic` are defined there. Every backend has to reproduce its traps, not replace them
(`docs/SPEC.md` §8.5).

Concurrency lives in `compiler/interpreter/concurrency.js` (182 lines) and, for the `js` backend, in
the generated `ruu-concurrency.mjs`, which uses Node worker threads.

## The backend seam

A backend is an object with a fixed shape, documented in `compiler/backend/README.md` and declared in
`compiler/backend/index.js`:

```text
id          short name used as --backend=<id>
target      one line saying what it produces
status      'works', or 'missing-toolchain' when only software is in the way
summary     a sentence for `ruu backends`
coverage    what it accepts, so a rejection is never a surprise
available() {ok, reason}   whether this machine can use it right now
emit(unit)  -> artifact {backend, files: [{path, contents}], entry, note?}
run(unit)   optional; only for a backend that executes in this process
```

Adding a backend is one module and one line in `BACKENDS`. The front end, the IR and the optimizer
are shared, and `docs/BACKENDS.md` is where each backend's accepted subset is written down.

A refusal is a value, not an exception path: a backend throws `UnsupportedByBackend`, which carries
the construct and its position, and the CLI prints it as a located `E-BACKEND` diagnostic and exits
1. That is what keeps "this backend cannot compile that" distinguishable from "the compiler is
broken". The four backends differ mostly in how often they need to say it: `js.js` has 33 refusal
sites, `llvm.js` 213 (it is the largest first-party file in the tree, vendor excluded), and
`wasm.js` 6, because wasm reuses the llvm lowering and then refuses the things a `wasm32-wasi`
module cannot do. Those three numbers are a count of `UnsupportedByBackend` in each file, and
`tests/backend_refusal_sites.test.js` keeps them equal to the tree: a refusal site added without
this sentence changing turns the test red. The file itself is 26,400 lines at commit `770d648a`,
and that figure is stated with its commit because it grows with every landing - it said 19,326
here while the tree had moved on, and a line count with no commit beside it is wrong within a week.

| Backend | What it produces | Where its limits are |
|---|---|---|
| `interpreted` | nothing: it runs the optimized IR in this process | accepts everything the front end accepts |
| `js` | `program.mjs` plus `ruu-runtime.mjs` (and `ruu-concurrency.mjs` when the program uses workers) | `docs/BACKENDS.md` §"js" |
| `llvm` | LLVM IR, an object file, and a native executable linked with the `clang` inside zig | `docs/BACKENDS.md` §"llvm", including its cross targets |
| `wasm` | a `wasm32-wasi` module plus a `program.mjs` harness for `node:wasi` | `docs/BACKENDS.md` §"wasm" |

## The rest of the tree

| Directory | What it is |
|---|---|
| `compiler/backend/apk/` | the APK/AAB toolchain: manifest encoder, signing, dex wrapper assembly, no Android SDK, no Java, no Gradle (docs/ANDROID_PLATFORM.md) |
| `compiler/site/` | `ruu site build` / `site serve`: prerendered routes for a web project |
| `compiler/format/` | `ruu fmt`: indentation, trailing whitespace, blank-line runs, final newline, and nothing else |
| `compiler/lsp/` | `ruu lsp`: a language server on stdin/stdout (diagnostics, hover, definition, references, completion) |
| `compiler/audit/` | `ruu audit`: the checks that are not about types (docs/AUDIT.md) |
| `compiler/capabilities/` | the static capability allow-list (docs/CAPABILITIES.md) |
| `compiler/package/` | `ruu.json`, `ruu.lock`, `deps/`, `ruu add`/`remove`/`lock`/`verify`/`tree`/`cache` |
| `compiler/stdruu/` | the modules written in Ruu that ship with the compiler (`kit`, `gfx`, `gl`, `channel`, `sound`, `iter`, ...) |
| `std/`, `crypto/` | the standard library signatures and the cryptography in JavaScript |
| `engine/`, `fb/` | the native GPU work and the host framebuffer shim |
| `conformance/`, `tests/` | the cross-backend comparison and the unit suite |

## The gates

Three gates matter, and they are the three the release workflow runs:

```console illustrative
$ npm test                 # tests/*.test.js
$ node conformance/run.js  # every conformance program through every backend
$ npm pack                 # then install the tarball into a throwaway prefix
```

`npm test` needs Node 20 or newer; its `llvm` and `wasm` parts also need zig on the `PATH` or in
`$RUU_ZIG`, and without it those tests skip (or fail where a test asserts a build), which is why a
run without zig is not a release check. The browser tests need Chrome and skip without it. Two gates
are about the documentation itself: `tests/docs_examples.test.js` compiles every Ruu program printed
in the docs and compares the output the page claims, and `tests/errors_doc.test.js` fails when
`docs/ERRORS.md` no longer matches the compiler's messages.

What the numbers do not cover: everything here was measured on Linux x86_64 with Node 22.23.5 and
zig 0.17.1. macOS, Windows, a real phone, Firefox and Safari are untested (`docs/STABILITY.md`).
