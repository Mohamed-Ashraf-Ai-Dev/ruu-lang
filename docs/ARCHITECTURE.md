# Ruu architecture

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

## Environment

This table describes one machine this page was written and checked on, not a requirement. It is
here because the backends report honestly what their toolchain can do, and that answer depends
on the machine.

| Tool | Status on the machine this page was checked on |
|---|---|
| Node.js 22 | present (22.23.5), the compiler host; the only thing `check`, `run`, `test` and the js backend need |
| gcc, make, python3 | present (x86_64); not used by the compiler |
| zig (which carries clang, `zig cc` and wasm-ld) | one 55 MB download, see docs/BACKENDS.md; it is what assembles the llvm and wasm artifacts |
| Android SDK, NDK, Java, Gradle | never needed: APK and AAB assembly, signing and the manifest encoder are in-house under `compiler/backend/apk/` |

The machine this page was last checked on has node 22.23.5 and zig 0.17.1, so `ruu backends`
reports all four backends ready; `docs/INSTALL.md` quotes that output, and the output without zig
beside it. The llvm and wasm backends are written and their code generator lowers every program in
`examples/` and `conformance/programs/`; whether they can assemble and run on a given machine is
what `ruu backends` answers, and without zig they report `unavailable: zig cc not found` rather
than failing. A backend is written against a separate interface and can only be executed where its
toolchain exists.

## Pipeline (what exists)

    source
      -> lexer            compiler/lexer/
      -> parser           compiler/parser/            AST
      -> module loader    compiler/modules/loader.js  imports resolved, one linked program
      -> checker          compiler/semantic/checker.js   types, generics, traits, contracts
      -> ownership pass   compiler/semantic/ownership.js moves, borrows, returned references
      -> IR lowering      compiler/ir/lower.js
      -> optimizer        compiler/ir/optimize.js     folding, propagation, DCE, branch folding
      -> backend          compiler/backend/
             interpreted  runs the optimized IR in this process
             js           emits a JavaScript program plus the runtime it imports
             llvm         emits LLVM IR and links a native executable through zig cc
             wasm         emits a wasm32-wasi module and a node harness that runs it

`ruu run` is that whole pipeline: it checks, lowers, optimizes and then interprets the
optimized IR, so the optimizer is on the path of every program that runs. `--emit-ir` prints
the optimized IR, `--emit-ir=raw` prints it before optimization.

The interpreter (`compiler/interpreter/`) is the semantic ground truth: checked arithmetic,
bounds checks, exact decimals, contracts, invariants and `atomic` rollback are defined there.
Every backend has to reproduce its traps, not replace them.

Modules are linked into one program before checking: the loader renames each module's items to
a qualified name and rewrites the references that pointed at them, so nothing after it knows
that modules exist. `import lib.util;` resolves `lib/util.ruu` or `lib/util/mod.ruu` in the entry
file's directory first and then in the directories the project declares as module roots, nearest
first; it never looks next to the importing file and never above the entry directory, so a bare
name means one file in every module of one build (docs/SPEC.md S7.2, docs/REFERENCE.md S13).
Imports are not transitive, and a cycle links instead of hanging.

## Layout (only directories that contain real code)

    compiler/lexer/        tokens and scanner
    compiler/parser/       recursive-descent parser producing the AST
    compiler/modules/      import resolution and linking
    compiler/semantic/     checker, ownership pass, prelude, stdlib signature table
    compiler/types/        the shared type representation
    compiler/ir/           lowering, optimizer, printer, the compile-and-run entry point
    compiler/backend/      the backend registry, the interpreted, js, llvm and wasm backends
    compiler/format/       `ruu fmt`
    compiler/audit/        `ruu audit`
    compiler/tools/        `ruu clean` and the internal-error renderer
    compiler/interpreter/  reference interpreter and runtime errors
    bin/ruu.js             CLI: check, run, test, build, backends, fmt, audit, clean
    std/                   crypto natives, Vec natives, the standard library and its signatures
    crypto/                hash, MAC, KDF, cipher, signature, verification, randomness
    tests/                 node:test suites for every part above
    examples/              programs that run on the interpreter and compile to js (18 of 18)
    docs/                  this file, REFERENCE.md and the rest of the documentation

## Stages

1. Lexer, parser, AST: done.
2. Type system, checked arithmetic, decimal/money, generics, traits, trait objects, contracts:
   done.
3. Ownership and borrow checking: done.
4. Reference interpreter: done.
5. IR, optimizer, backend interface, `ruu run` through the IR: done.
6. JavaScript backend: done for a documented subset; it refuses what it cannot compile with a
   located error rather than approximating it.
7. Cryptography in JS, known-answer and differential tests: done.
8. Standard library modules (core, collections, math, string, io, filesystem, time, json,
   binary, testing): callable from Ruu source and tested from Ruu source.
9. LLVM backend, WebAssembly, Android and native targets: written, and their code generator
   lowers every program in `examples/` and `conformance/programs/`. Assembling and running
   them needs zig: with it, `ruu backends` reports both ready and both build and run here
   (docs/INSTALL.md); without it they are reported `unavailable` rather than claimed.
10. Int64 async/await is implemented on interp/NodeJS (CONCURRENCY.md). The package manager exists:
    `ruu add` and `ruu.lock` (exact versions only). Capabilities (`--allow`, `ruu.caps.json`, docs/CAPABILITIES.md) and the language server
    (`ruu lsp`) exist. Full taint analysis: not done. The checker reports E0900 for what it cannot handle.

## Deliberate choices

- Exact numbers never pass through a float: decimals are carried as an unscaled integer plus
  a scale, and every division names its scale and rounding rule.
- The checker reports what it cannot handle (E0900) instead of guessing, so nothing passes by
  accident.
- The interpreter is the reference: every later backend has to reproduce its traps, not
  replace them.
- `ruu fmt` decides indentation and nothing else: it fixes indentation, trailing whitespace,
  blank-line runs and the final newline, and it keeps every comment where it is. It never re-spaces
  an expression, so it cannot change what a program means.
- `fs::` is confined to the working directory - the same root `ruu run`, `ruu test` and a built
  artifact use - unless the caller widens it (`--fs-root=<dir>`, `--fs-root=program` for the
  program's own directory, or `--fs-open`), so a program
  you downloaded cannot read or write outside the place you ran it from.
