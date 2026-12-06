# `ruu audit`: the checks that are not about types

The front end refuses programs that break the type rules, and the ownership pass refuses the
ones that would use a moved or aliased value. `ruu audit` adds the questions a reviewer would
ask about a program that already compiles.

```sh
ruu audit program.ruu
```

Every finding carries a file, a line and a column, because a finding you cannot jump to is
not worth printing. The command exits 1 when it reports at least one error and 0 when it
reports only warnings or nothing at all. `ruu check` runs the type, ownership and capability
checks but not this pass, so a warning here (E-A103, E-A105, E-A110, E-A120) does not fail
`ruu check`, and a program `ruu check` rejects never reaches the audit: its own diagnostics are
printed either way, and the audit adds the security findings on top.

```text
program.ruu:3:8: warning[E-A110]: untrusted text from a file read (fs::read_text) reaches print
2 finding(s), 1 error(s)
```

## Codes

| Code | Severity | Reported for |
|---|---|---|
| E-A000 | error | the program could not be loaded at all: an unexpected failure rather than a diagnostic, reported so the audit never hides a crash. A program with ordinary compile errors reports those codes instead (E0200, E0400 and so on) |
| E-A100 | info | an `unsafe` block, where every operation inside is on the author to justify |
| E-A101 | error | `crypto::reveal` outside an `unsafe` block |
| E-A102 | error | a `secret` value handed to `print` or `to_string`, which would write it out in the clear |
| E-A103 | warning | a cast between integers that narrows, so the value may not survive it |
| E-A104 | warning | `old()` outside an `ensures` clause, where it has nothing to refer to |
| E-A105 | warning | `assert` or `verify` on a condition that is already a literal |
| E-A110 | warning | untrusted text from a source reaches a sink (see below) |
| E-A120 | warning | a handle from `sql::open`/`sql::prepare`, `text::font_load`/`shape`/`glyph_render` or `img::decode` is never closed in the function that opened it; the runtime frees it at process exit, but it leaks while the program runs |

## E-A110: untrusted text reaching a sink

This is the one rule that looks at data flow rather than at one node.

**Sources.** `fs::read_text`, `fs::read_bytes`, `fs::read_range`, `fs::list_dir`, `io::read_line`,
`io::read_all`, `os::args`, `os::env`, `json::parse` and `crypto::reveal`. Anything that came from outside the
program is untrusted until the program says otherwise.

**Sinks.** `print`, `io::print*` and `io::eprint*` (text written to the terminal), `fs::write_text`,
`fs::append_text`, `fs::write_bytes`, and any path argument passed to an `fs::` function - a
path built from untrusted text is a directory-traversal risk even when nothing is printed.

**Propagation.** Within one function body the check follows the value through locals,
`+` concatenation, struct fields, tuple and `Vec` elements, `match` bindings, and both arms of
`if` and `match`. Loop bodies are visited twice so a value carried round a loop is still
followed. Numbers derived from untrusted text are not reported: converting text to an integer
is a parse, and the result is a number, not text.

**Limits, stated plainly.** The check is intraprocedural: it does not follow a value into a
function and back out, so a function that sanitises its input looks exactly like one that
passes it through. There is no way to annotate a sanitizer, and taint is not followed through
references. A program that needs a stronger guarantee should keep the untrusted value and its
sink in one function, where the check can see both.

The rule is a warning on purpose. It is a review aid, not a proof, and a finding is a question
to answer rather than a refusal.

## Dependency audit

`ruu audit <file>` inside a project (a `ruu.json` at or above the file) also audits the
dependencies. `--deps-only` skips the source audit; `--advisories=<file>[,<file>]` adds a local
advisory list. The audit is read-only. `ruu run` and `ruu build` write a missing `ruu.lock` and
re-vendor `deps/`; the audit does neither, so it reports the state you actually have.
Imports in the audited file resolve through the existing lock and `deps/`.

| Code | Severity | Meaning |
|---|---|---|
| E-D001 | error | `ruu.json` lists dependencies but there is no `ruu.lock` |
| E-D002 | error | `ruu.json` and `ruu.lock` disagree (name on one side, or a version), or the lock is unreadable |
| E-D003 | error | `deps/<name>` does not hold the bytes the lock's sha256 integrity recorded |
| E-D004 | error | `deps/<name>` is missing |
| E-D005 | error | `deps/` holds a package the lock does not list |
| E-D006 | error | a locked package's own manifest name or version differs from the lock, its entry file is missing, or it needs a package the lock lacks |
| E-D007 | error | a symlink inside `deps/` |
| E-D008 | warning | not pinned to something immutable: a path outside the project, or a git ref that is not a 40-hex commit |
| E-D009 | error | a dependency cycle in the lock |
| E-D100 | error | a locked package matches an advisory |
| E-D101 | error | an advisory file is unreadable or malformed |
| E-D110 | info | what a dependency's source can reach: unsafe blocks, fs, io, os, time, random |
| E-D111 | warning | a dependency can write files, exit the process, read the environment or use the network |

Advisories are a local JSON file (`ruu-advisories.json` in the project root is read
automatically): `{"advisories":[{"id":"RUU-1","package":"util","versions":">=1.0.0 <1.0.3","summary":"...","severity":"error"}]}`.
`versions` is space-separated comparators (`< <= > >= =`) that must all hold. There is no network
and no bundled database: "no advisories" means none in the list you gave, and the report line
says which files were consulted.

What it does not do: it does not check that a dependency's source matches an upstream (the lock
pins bytes, not provenance), and E-D110/E-D111 are textual: a native called through a name the
scan does not know is not seen.
