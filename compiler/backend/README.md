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
distribution (`zig cc`), producing a native executable for this machine. A small C runtime
reproduces the interpreter's semantics trap for trap, including the trap's file:line:col.
It accepts nearly everything the interpreter runs, with one known divergence: a `string`
holding a NUL byte traps natively and not on the host.

This page does not repeat the accept list. It used to, and the copy went two releases out
of date while the backend kept gaining `Vec`, references, optionals, `impl` blocks, floats
and the collections maps, which made the copy the thing a reader trusted. The lists kept
beside the code, and therefore moving with it, are the `coverage` field of the backend
object in `llvm.js`, "What it accepts" and "What it refuses" in `docs/BACKENDS.md`, and
`conformance/MATRIX.md`, which records a run of every program in `conformance/programs/`
on `js`, `llvm` and `wasm`.

### `wasm` - WebAssembly through the same lowering

Uses the llvm backend's code generator verbatim, assembled for wasm32-wasi by `zig cc
-target wasm32-wasi` and linked with the same C runtime. The artifact adds a
`program.mjs` harness that runs the module on `node:wasi` (node 20+), forwarding stdout,
stderr and the exit code. The accepted subset and trap behavior are the llvm backend's.

## What is still missing, and why

The residue is short, and each item carries its reason in `docs/BACKENDS.md` under "What it
refuses": a `Vec` or fixed array of `int128`/`uint128`; `core::clone` of an optional that
holds an aggregate; a closure that captures a shielded local; `os::exit` on the Android
target; the structured task extension (`concurrent::start_int64`, `concurrent::task_result`,
`concurrent::cancel_task`); and any std call the backend has no lowering for, which is
refused by name with a located `E-BACKEND`. Widening those needs the runtime work that
section describes.

Anything not in that list is expected to work. If it does not, that is a defect rather than
a gap, and `conformance/` is where it shows up: a program the backend cannot compile is
recorded as `REFUSED` in the matrix, so this page and the matrix cannot drift apart without
a row changing.
