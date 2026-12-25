# Capabilities: what a package may do with std

Status first, because a security feature that overstates itself is worse than none.

| | State |
|---|---|
| Static check of every loaded source file against a grant, on `check`, `run`, `test` and `build` (all backends) | **Enforced** |
| Per-package grants (`ruu.caps.json`) and a process ceiling (`--allow=`) | **Enforced** |
| `extern` treated as a capability (`ffi`) | **Enforced** |
| Network (`net.connect`) | **Enforced** for all `net::` calls (docs/STDLIB.md): they need the capability and a host named with `--net-allow`. The interactive sockets (`net::dns_resolve`, `net::tcp_*`, `net::ws_*`) exist on the native llvm backend only; the interpreter and the js backend answer `Err(net::unsupported_backend)`. `http::`, `tcp::`, `udp::` and `dns::` stay reserved: any use is refused unless granted, so one added later starts out covered. |
| Starting a child program (`process.spawn`) | **Enforced** statically, like every other native, and again at run time by `--cap=spawn`: the interpreter and the js backend answer `Err(process::denied)` and the native binary traps with the same code. The native llvm targets (Linux, macOS, Windows) implement it; Android refuses it at build time (an app cannot start another program: the sandbox denies exec) and wasm refuses it at build time (there are no processes). |
| Checks while the program runs | **Not done.** Nothing is re-checked at runtime. The only runtime limit is the older fs directory confinement (`--fs-root`, `--fs-open`). |
| Per-directory grants such as `fs.read:/data` | **Not done.** Use `--fs-root`. |
| Restricting `print()` and other prelude functions | **Not done.** They are not capabilities. `io.stdout` covers only the explicit `io::` natives. |

## Capabilities

`fs.read` (exists, is_file, is_dir, size, read_text, read_bytes, read_range, list_dir), `fs.write` (write_text,
write_bytes, append_text, create_dir, create_dir_all, remove_file, remove_dir, rename), `io.stdin`,
`io.stdout` (io::print, print_line, eprint, eprint_line), `os.env`, `os.exit`, `os.args`,
`time.clock` (now_millis, now_unix), `random` (crypto::random_bytes, random_secret),
`process.spawn` (process::run, process::spawn), `net.connect`
(reserved), `ffi` (any `extern`, and the `ffi::` natives that load a library at run time). `sql::open` maps to `fs.write` (opening a database can create
or write a file; reads within the fs sandbox are covered by the same grant). Pure helpers (fs::join, basename, dirname, the rest of time::,
math, string, json, collections) need nothing. Grants may be an area wildcard (`fs.*`) or `*`.

## Granting

`ruu.caps.json` in the project root (the entry file's directory for a program with no ruu.json):

```json
{ "root": ["io.stdout"], "packages": { "util": ["fs.read"] } }
```

* With the file present, a package it does not list gets nothing.
* Without it, nobody is restricted. This is opt-in so existing programs keep working.
* `--allow=fs.read,io.stdout` is a ceiling for the whole process: nothing outside it is granted to
  anyone, whatever the file says. `--allow=` grants nothing.
* An unknown capability name, an unknown field, or invalid JSON is a usage error (exit 2).

A violation is `error[E-C001]` with the file, line and column of the first mention, and nothing
runs or builds.

## When a capability is denied

The check is the same on every backend and it happens at RUN time: the interpreter, the js backend
and a built binary all report `os::denied` or `process::denied` and exit 1. The REMEDY is not the
same, because the fact is not the same.

* The interpreter and the js backend take the capability on the command line (`--cap=env`), so their
  message names the flag to run with.
* A built binary had the capability compiled in or it did not. It cannot be granted one at run time,
  so its message says the binary was built without it and names the flag to rebuild with.

Telling the user of a built binary to run it with `--cap=env` would be worse than saying nothing: it
is a command that reproduces the same trap. The two messages share an opening and differ in the clause
that actually differs - "run with" against "this binary was built without the capability: rebuild
with" - and that difference is the correct one to keep.

## Why a static check is enough, and where it is not

A native can only be called by writing its name: there is no reflection, no eval, and `import`
cannot alias a std namespace (`import fs as f` is refused). The scan blanks comments and string
literals, then matches `name :: name` with any whitespace or comments between the parts. A name
that is mentioned counts even in dead code, which is the safe direction.

It stops being enough at the edges: `extern` and `unsafe` reach code the compiler cannot see, so
`extern` needs `ffi` and a package granted `ffi` is trusted with everything. The scan is also
per package, not per call: a granted package that lends a capability through its own public
functions hands it to its callers. That is how a library works, and the grant is for the library.

## With the dependency auditor

`ruu audit` reports what each dependency can reach (E-D110, E-D111) with no policy needed. Use it
to decide what to put in `ruu.caps.json`.
