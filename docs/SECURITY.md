# The security model

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

This page says what the runtime protects, what it does not, and what a check is worth. It is
written to be useful before it is reassuring: nothing in this tree has been reviewed by anyone
outside the project, and the cryptography makes no side-channel claim.

## What the language guarantees by default

- **Memory safety in safe code.** There are no raw pointers, no pointer arithmetic and no
  `free`. A program reaches foreign memory only through `extern "C"` or `ffi::`, and both require
  `unsafe { }` (`E0310`), which is the author's promise, not a check.
- **Checked arithmetic.** Integer overflow, division by zero and out-of-bounds indexing trap
  (`[overflow]`, `[divzero]`, `[bounds]`) on every backend, in every build mode. Nothing wraps by
  accident; `atomic_add` is the one operation that wraps on purpose.
- **Ownership.** A value is moved at most once, and a borrow cannot outlive what it borrows
  (`E07xx`). The two places the pass does not reach are stated in `docs/SPEC.md` §6.6.
- **Secrets.** A `secret` cannot be printed, compared with `==` or cast (`E0301`, `E0303`), a
  shielded value cannot be copied or passed by value (`E0312`, `E0313`), and `crypto::secret_eq`
  compares without an early exit.
- **Exact numbers.** `decimal` and `money` never pass through a float, and division needs an
  explicit rounding rule (`E0211`), so money cannot drift silently.

These are properties of the language, and they hold before any policy is configured.

## What a capability check does

A program's reach into the platform is a declared list, checked statically over every loaded source
file on `check`, `run`, `test` and `build`, for every backend. The capabilities are `fs.read`,
`fs.write`, `io.stdin`, `io.stdout`, `os.env`, `os.exit`, `os.args`, `time.clock`, `random`,
`process.spawn`, `net.connect` and `ffi`.

The check is opt-in through `ruu.caps.json`, and `--allow=<cap,...>` is a ceiling over whatever that
file grants. A violation stops the build before anything runs:

```console
$ cat app.ruu
fn main() -> Result<()> {
  let t = fs::read_text("a.txt")?;
  print(t);
  return core::ok(());
}
$ cat ruu.caps.json
{ "root": [] }
$ ruu run app.ruu
app.ruu:2:11: error[E-C001]: (root program) uses fs::read_text and needs the 'fs.read' capability, which it was not granted (ruu.caps.json); grant it by adding "fs.read" to "root" in ruu.caps.json, or pass --allow=fs.read
```

A ceiling beats a grant, which is what makes `--allow` usable in a wrapper script:

```console
$ ruu run app.ruu --allow=io.stdout
app.ruu:2:11: error[E-C001]: (root program) uses fs::read_text and needs the 'fs.read' capability, which it was not granted (ruu.caps.json); grant it by adding "fs.read" to "root" in ruu.caps.json, or pass --allow=fs.read
```

An unknown capability is a usage error, and the message lists what exists:

```console
$ ruu run app.ruu --allow=nope
ruu: --allow: unknown capability 'nope' (known: ffi, fs.read, fs.write, io.stdin, io.stdout, net.connect, os.args, os.env, os.exit, process.spawn, random, time.clock, area wildcards like fs.*, and *)
```

Four capabilities are denied by default on every backend, whatever the policy says, because the
grant is a separate switch: `os::env` (`--cap=env`), `os::args` (`--cap=args`), starting a child
program (`--cap=spawn`), and the network (`net.connect` plus `--net-allow=<host>`). Without the grant the
operation answers `os::denied`, `process::denied` or a net error instead of running, and on a built
artifact the trap names the grant the binary is missing. The Android build is the exception: its
build policy grants `os::env`, `os::args` and an open filesystem by default (`docs/ANDROID.md`).

`fs::` is confined to the working directory unless the caller widens it (`--fs-root=<dir>`,
`--fs-root=program`, `--fs-open`).

## What each capability denies, and what it says

Every row below was run on this tree: the program, the refusal, and the exit status are what the
compiler and the runtime actually produced. `docs/CAPABILITIES.md` is the reference for the names and
for the static check; this table is what a person sees when a program is refused.

| Capability | Granted by | What a refusal looks like |
|---|---|---|
| `fs.read`, `fs.write` | nothing, inside the filesystem root; `--fs-root=<dir>` moves the root, `--fs-open` removes it | a path outside the root is a value, not a trap: `Err(fs::outside_root)`. With a `ruu.caps.json` present, a missing grant stops the build: `error[E-C001]: (root program) uses fs::read_text and needs the 'fs.read' capability, which it was not granted (ruu.caps.json); grant it by adding "fs.read" to "root" in ruu.caps.json, or pass --allow=fs.read` |
| `os.env` | `--cap=env` | a trap, exit 1: `p.ruu:1:19: runtime error [std] os::env: os::env needs the capability: run with --cap=env (os::denied)`. In a built binary the same call says `this binary was built without the capability: rebuild with --cap=env` |
| `os.args` | `--cap=args` | the same shape, naming `os::args` and `--cap=args` |
| `process.spawn` | `--cap=spawn`, and only where the backend implements it (the native llvm targets; Android and wasm refuse the program at build time) | the call answers `Err(process::denied)` and the program keeps running |
| `net.connect` | the capability plus a host named with `--net-allow=<host>` | the call answers `Err(net::denied)` |
| `ffi` | the `ffi` grant in `ruu.caps.json` or `--allow=ffi`; any `extern` counts as `ffi` | the interpreter cannot load a library at all and answers `Err(ffi::unsupported_backend)`; the static check refuses a missing grant with `E-C001` before anything runs |
| `io.stdout`, `io.stdin`, `time.clock`, `random`, `os.exit` | nothing | these are never refused at run time. A `ruu.caps.json` or `--allow=` can refuse them, and then it is `E-C001` at build, not a run-time answer |

The two shapes matter to a reader: **a missing capability that is checked at run time comes back as
a value the program handles** (`Err(process::denied)`, `Err(net::denied)`, `Err(fs::outside_root)`),
except for `os::env` and `os::args`, which trap, because the alternative is handing a program an
empty environment it cannot tell from a real one. **A missing capability that is checked statically
is a build error**, and nothing runs.

The two `os::env` messages are worth telling apart, because only one of them can be fixed by
retrying. The interpreter says `run with --cap=env`: the next run with that flag works. A built
binary says `this binary was built without the capability: rebuild with --cap=env`: the grant was
decided at build time and baked into the artifact, so the run has to be replaced, not repeated.

## What a program can reach

- **The filesystem, inside one root.** The root is the directory the command was run from, or what
  `--fs-root` names, or what the build baked in. `..` cannot climb out, and a path that tries is
  `fs::outside_root`.
- **The network, one host name at a time.** `--net-allow=<host>` lists the names a program may
  connect to, and the check is on the name in the URL, not on the address it resolves to.
- **Its own environment and arguments, only when granted.** `--cap=env` and `--cap=args` are the
  switch, and a built artifact carries the answer it was built with.
- **Child processes, only when granted and only on a backend that has them.**
- **Anything a C library or a JavaScript host can do, once `extern` is in play.** That is the
  boundary the type system stops at, and no capability narrows what the C side does internally.
- **Its own output.** `print` is not a capability and cannot be restricted; `io.stdout` covers only
  the explicit `io::` natives.

What it cannot reach: a path outside its root, a host that is not on the allow-list, another
process, or the environment, unless a flag or a project file grants each one. There is no
per-call check, so a grant is for the whole program.

## What the capability check is not

It is a static allow-list, not a sandbox, and the difference matters:

- **Nothing is re-checked while the program runs.** There is no per-call policy, no per-directory
  grant such as `fs.read:/data`, and no runtime monitor. A capability granted for one call is
  granted for every call of that native.
- **`extern` is trusted.** A package granted `ffi` can call any C function, and C can do anything the
  process can do. `unsafe` is where the type system stops.
- **A grant is per package, not per call.** A package granted `fs.write` can lend that capability
  through its own public functions. That is how a library works, and the grant is for the library.
- **A worker is not a sandbox.** A worker thread inherits the parent's filesystem and environment
  permissions (`docs/CONCURRENCY.md`).
- **`print` is not a capability.** It cannot be restricted, and `io.stdout` covers only the explicit
  `io::` natives.
- **A `--net-allow` name is checked, the address it resolves to is not.** The allow-list matches the
  host name in the URL; a name that resolves to a loopback or private address is still reached. Allow
  only names you control or trust.
- **There is no memory cap.** A `Vec` that grows without end uses memory until the operating system
  stops the process (`docs/STABILITY.md`).

## `ruu audit`: what it adds

`ruu audit` looks for the things a reviewer would ask about in a program that already compiles:
`unsafe` blocks, `crypto::reveal` outside `unsafe`, a secret reaching `print`, narrowing integer
casts, `old()` where it means nothing, `assert` on a literal, untrusted text reaching a sink
(`E-A110`, a warning), and handles that are never closed (`E-A120`, a warning). It also audits the
dependency graph: `ruu.json` against `ruu.lock`, `deps/` against its integrity hashes, symlinks, and
advisory files.

Every finding is a heuristic, not a proof. A clean audit is not a security review, and the taint
analysis behind `E-A110` is a heuristic over one function's worth of dataflow.

## The platform boundaries

| Boundary | What protects it |
|---|---|
| the filesystem | the `fs::` root confinement and the `fs.read`/`fs.write` capabilities |
| the network | `net.connect` plus an explicit host allow-list, plain HTTP only, no sockets in the browser page |
| child processes | `process.spawn` statically, and `--cap=spawn` at run time; refused at build time on Android and wasm |
| the environment | `os::env`/`os::args` default-deny, baked in at build time on the native backends |
| an Android app | the platform's own app sandbox: the process is the app's, the APK is signed, and the permissions the project declares are the permissions the app requests |
| the browser page | a `wasm` module with a WASI shim: no filesystem, no network, no sockets |

## What is not claimed

- **No external review.** Nothing here has been audited by anyone outside the project.
- **No constant-time claim.** The cryptography is not written to be constant-time and makes no
  side-channel claim (`docs/CRYPTO.md`), except for `crypto::secret_eq`, which is documented as
  constant-time.
- **No sandbox against hostile native code.** `extern "C"` and `ffi::` reach code the compiler cannot
  see; a malicious C library is as dangerous as a malicious program in the same process.
- **No defence against a hostile `ruu.json`, `deps/` or build script beyond what `ruu verify` and
  `ruu audit` report.** Vendored dependencies are checked against `ruu.lock` integrity hashes, not
  reviewed.
- **No protection from a toolchain you did not choose.** `--backend=llvm` and `--backend=wasm` run
  the `clang` inside whatever zig you point them at.

`docs/CAPABILITIES.md` is the reference for the check itself, `docs/AUDIT.md` for the codes, and
`docs/SPEC.md` §11 for the normative statement.
