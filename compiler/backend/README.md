# Backends

The front end (lexer, parser, checker, ownership pass, IR, optimizer) is shared by every
backend. A backend's whole job is to turn an optimized IR unit into something that runs.

## The interface

`compiler/backend/index.js` holds the registry. A backend module exports one object:

| field | meaning |
| --- | --- |
| `id` | short name, used as `ruu build --backend <id>` |
| `target` | one line saying what it produces |
| `status` | `works` when the path is complete, `missing-toolchain` when only absent software blocks it |
| `summary` | a sentence for `ruu backends` |
| `coverage` | what it accepts, so a rejection is never a surprise |
| `available()` | `{ ok, reason }` - whether this machine can use it now |
| `emit(unit)` | returns `{ backend, files: [{ path, contents }], entry, note }` |
| `run(unit, opts)` | optional; only for backends that execute in this process |

Anything a backend cannot compile must raise `UnsupportedByBackend` naming the node and
the reason. A backend that quietly emits something else is worse than one that refuses.

## What exists

### `interpreted` - the reference backend

Runs the optimized IR in this process, and covers every construct the checker produces.
It is an interpreter, not machine code, and the documentation says so. Its artifact is the
canonical IR listing, which is exactly what it will execute. `ruu run` uses this backend.

### `js` - ahead-of-time JavaScript

Emits a self-contained JavaScript program (plus a small runtime module) for the documented
subset of the language, so a compiled program runs on plain `node` with no Ruu installed.
Constructs outside the subset are rejected with a diagnostic, never approximated. See the
header of `js.js` for the list.

### `llvm` - native executables through LLVM IR

Emits textual LLVM IR and assembles and links it with the clang inside the zig
distribution (`zig cc`), producing a native executable for this machine. The subset:
integers up to 64 bits with the interpreter's checked semantics, bool, string, unit,
control flow, structs by value (invariants enforced on build and field write), enums
with payloads and match (guards, or-patterns, range patterns), tuples, fixed arrays with
bounds-checked indexing, and exact decimals/money with div_round. A small C runtime
reproduces the interpreter's semantics trap for trap, including the trap's file:line:col.
Everything else is refused with a located error. See docs/BACKENDS.md for the subset,
the toolchain download and the runtime's design.

### `wasm` - WebAssembly through the same lowering

Uses the llvm backend's code generator verbatim, assembled for wasm32-wasi by `zig cc
-target wasm32-wasi` and linked with the same C runtime. The artifact adds a
`program.mjs` harness that runs the module on `node:wasi` (node 20+), forwarding stdout,
stderr and the exit code. The accepted subset and trap behavior are the llvm backend's.

## What is still missing, and why

Widening the native and wasm backends to the whole language needs, in order:

1. Vec and its natives (growable storage with a length header, on the same heap-block
   layout the fixed aggregates already use),
2. an address-taken story for references (`&T` is a get/set pair in the interpreter's
   model, not a pointer), which also unlocks methods and impl blocks,
3. closures and dynamic dispatch, which need the runtime type of every value,
4. optionals and `?`,
5. the crypto natives, and floats once determinism is decided.

Until those exist the backend refuses the constructs instead of emitting code that would
mean something else.
