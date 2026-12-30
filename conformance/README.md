# Conformance

Evidence that the same Ruu program behaves identically on every backend that accepts it.

## Run it

    node conformance/run.js

It writes `conformance/MATRIX.md` and `conformance/results.json`, prints a summary, and exits
`1` if any cell is MISMATCH (`2` if one of the programs is itself rejected by the reference,
`0` otherwise). Options: `--no-write` (do not touch the output files), `--only=js,llvm`
(restrict the columns), or pass `.ruu` files to run only those. No dependencies beyond node.
The native backend needs `zig` (`$RUU_ZIG`, the PATH, or a `zig/` directory beside the checkout,
see docs/INSTALL.md); without it the llvm column is SKIP with the reason.

## What is compared

The reference is `ruu run` (interpreter). Every other backend listed by `ruu backends` is
built with `ruu build --backend=<id>` and run with the command the build prints
(`run it with: ...`). A `wasm` column is always present: if the tree registers no `wasm`
backend it is SKIP, and it turns into real cells the moment one is registered.

Compared exactly, with no normalisation beyond ignoring the file name in a trap line:
stdout bytes, exit code, and for traps the message plus line and column
(`<file>:<line>:<col>: runtime error <message>` on stderr).

## Cell classes

- PASS: everything above is identical to the reference.
- REFUSED: the build exited non-zero with a located `error[E-BACKEND]` diagnostic. Allowed for
  a backend with a smaller subset. It is not a pass and is counted separately.
- NONDETERMINISTIC: the reference output differs between two runs (e.g. random key material). Not compared byte for byte; the cell checks exit code, trap, line count and that every line stable across the two reference runs is identical. Counted separately, never a pass. A failed check is MISMATCH.
- MISMATCH: it ran, or failed to build without a located refusal, and something differs.
  Always a bug on one side. Never loosened.
- SKIP: backend unavailable here, reason recorded.

## Programs

`examples/*.ruu` plus `conformance/programs/*.ruu`: small deterministic programs, one topic
each (integers, decimals, strings, interpolation, arrays, maps, control flow, functions,
closures, structs, enums/match, `?`/Result/Option, value copies, unsafe/atomic, contracts and invariants, shield/secrets, generics with bounds, trait objects, `&mut self` methods, string operations, integer limits, and a dozen runtime traps).
`04_interpolation.ruu` pins down interpolation holes, escapes and literal `{{`/`}}` braces.

## Fuzzing

`tools/fuzz/grammar.mjs` (seeded, reproducible) mutates these programs and the examples at the
token level, generates grammar-directed programs and byte-level garbage, and checks that the
front end always terminates with a located diagnostic or a clean accept, and that accepted
programs behave identically on the interpreter and the compiled backends. `tests/fuzz_grammar.test.js`
pins a fixed slice of it into CI. `conformance/fuzz/gen-*.mjs` write model-checked generated
suites (`.ruu` + `.exp` oracle) to a directory; run them through this runner with explicit paths,
e.g. `node conformance/fuzz/gen-int-ok.mjs /tmp/fz && node conformance/run.js /tmp/fz/*.ruu`.

## Working-directory contract

Each execution (every reference run, every backend run) gets its own fresh temporary directory
as its cwd, containing only a copy of the program as `prog.ruu`. The interpreter's default fs
root is the program's directory, so `fs::` and relative paths see the same sandbox on every
backend, and no run sees another run's files. Programs that touch the filesystem must use only
relative paths inside that directory (`58_fs_roundtrip`, `59_fs_outside_root`). Time programs
use fixed instants; the clock program prints invariants only.

## Oracles

If `programs/<name>.expected` (or `.exp`) exists, the reference stdout must equal it byte for byte
(a failure prints ORACLE-FAIL, adds a note to MATRIX.md and exits 1; `results.json` has an `oracle`
field per program). `75_argon2id_vectors` uses vectors computed with the reference C library.

## Other checks (each exits non-zero on failure)

- `node conformance/packages.mjs`: builds a project with a path dep and a git dep pinned to an exact rev
  (a later commit exists and must not be picked up), runs `ruu add`, compares run/js/llvm/wasm on
  main.ruu, including a trap inside a package function. Writes `packages-results.json`.
- `node conformance/crypto/argon2-lib.mjs`: 12 Argon2id vectors incl. RFC 9106 5.3 with secret and
  associated data, which the Ruu API (`crypto::argon2id`) cannot express.
- `node conformance/fuzz/gen-int-ok.mjs DIR` / `gen-int-trap.mjs DIR`: generate random integer-op
  programs (with `.exp` oracles for the ok set); run them with `node conformance/run.js DIR/*.ruu`.
- `node conformance/coverage.mjs [--uncovered] [--ns=math,string] [--json]`: the stdlib surface
  (`std/signatures.js` plus the crypto table) against the programs here, the examples and the tests,
  so a stdlib function no program calls is visible. `--strict` exits 1 when a function is called
  nowhere in the repository. Counts are a lower bound: macros and imported bare names are not followed.
  This is a manual tool and no CI job runs it: it is not a gate, and a green run says nothing about
  it either way.

## known/

Front-end bugs that are not backend differences (or programs the reference itself rejects). Not run by
the default matrix; see `known/README.md`.

## `ruu run` is interpreter-only and rejects build flags

`ruu run` never uses a backend, so `--backend=`, `--target=` and `--jni-class=` are build flags
and `ruu run` rejects them (exit 2, message pointing at `build`). Before that guard they were silently
ignored and `ruu run --backend=llvm` printed the interpreter's output, which looks like cross-backend
evidence and is not. Only `ruu build --backend=X` followed by executing the artifact is (what `run.js`
does). `node conformance/run-is-interpreter-only.mjs` asserts the guard (exit 0 when it holds, 1 if not).

## REFUSED split

MATRIX.md and the summary split REFUSED cells by the first refusal the backend reports: a missing
std/native call (`no function is compiled for ...`, `native '...' is not in the ... backend`) versus a
missing language feature. The backend stops at the first error, so a program counted under std/native
might also need a feature later; the split is an upper bound on "refused for one missing native".

## What `results.json` covers

`results.json` is a snapshot, not a live index. Nothing in CI regenerates or commits it: the
conformance job runs `node conformance/run.js` and its artifact is the matrix line, so the committed
file records whichever programs existed when a human last ran it.

As committed it records 231 programs and `conformance/programs/` holds 291. The 78 it does not cover
are listed in `conformance/UNCOVERED.md`; every one of them has since been run on the js column and
passed, so that list is a record of what the index misses, not a list of known failures. Before
reading a green line as coverage of the directory, read it as coverage of the 231.

The repair is one of two things, not a hand-built file: CI writes and commits `results.json` as part of
the run, or the runner refuses to report over an index that does not cover the programs on disk. An
index only a human can regenerate will always be stale.
