# Language server

`ruu lsp` runs a Language Server Protocol server on standard input and output. Point an editor's
LSP client at the command `ruu lsp` for files ending in `.ruu`.

| Feature | Behaviour |
| --- | --- |
| Diagnostics | Published on open, on every change and on save. They are the diagnostics `ruu check` prints for that file (parse, type, ownership and module errors), with the editor's unsaved text used instead of the file on disk. An error that lives in an imported file is published against that file. When the project has a `ruu.caps.json`, the capability gate's `E-C001` errors are published too, at the line and column `ruu check` reports. |
| Hover | A function (its signature), a struct, enum, trait or constant (its kind and name), a local (`let`, `var`, parameter, `for` variable, closure parameter or match-arm binding, shown as what it is and its type), a field of a value (`field x: int32`), a method of a value (its signature), an enum variant (`Enum::Variant`), a field in a struct declaration, or an expression that starts at the word (its checked type). |
| Go to definition | A local (`let`, `for` variable, parameter) goes to its declaration; a function, struct, enum, trait or constant goes to its declaration, in another file when it comes from an `import` (`lib::double`). |
| References | A local gives every use in its scope (the scope is exact: a shadowing binding in another block is not a use); a function, struct, enum, trait or constant gives its uses in the program, plus the declaration when the client asks for it. |
| Completion | Locals in scope, top-level items and keywords by prefix. After `.` or `?.`, the members of the value's own type: its fields, its methods, and its variants when it is an enum (an optional or a reference is followed to the type it holds). After `Type::`, the type's associated functions and an enum's variants; after a standard library namespace (`string::`, `fs::`), the functions that namespace has. Trigger characters are `.` and `:`. |
| Signature help | Inside a call, the callee's parameter list with the argument being typed highlighted. Works for functions, methods, associated functions and standard library functions. Trigger characters are `(` and `,`. |
| Rename | `textDocument/prepareRename` and `textDocument/rename` for a local (every use in its scope and its declaration) and for a top-level function, struct, enum, trait or constant (every use in the program). A new name that is not an identifier, or is a keyword, is refused. |
| Document symbols | `textDocument/documentSymbol` lists this file's top-level functions, structs, enums, traits and constants, plus the methods of its `impl` blocks as `Type::method` (flat list). |
| Workspace symbols | `workspace/symbol` searches the declarations of the loaded program, this file and every imported module, by substring. Prelude items are left out. |

Completion, signature help and hover on a value's members are typed, not guessed: the server asks
the checker what the receiver's type is. A half-typed line does not parse, so the request is
answered against a probe of the buffer with the statement closed at the cursor
(`p.` is checked as `p.__ruu_probe`, `f(a, ` as `f(a, __ruu_probe)`). The probe is what makes
member completion work while the line is still being written; it never changes the buffer and never
reaches the editor.

Documents are synchronised in full on each change. The server re-checks the whole program for each
change, which is fine for the file sizes Ruu programs have today but is not incremental. A
completion or signature request runs one more check of the probed buffer, which costs a few
milliseconds on the programs Ruu has today.

Packages: a project's `ruu.lock` is read so an `import` of a package dependency resolves exactly as
`ruu check` resolves it, and an error inside a package's own source is published against that file at
the position the command reports. The server never resolves, fetches or vendors packages itself: a
project whose lock file does not exist yet shows the import error until `ruu` has written the lock,
and a `deps/` directory that is missing or modified is reported as an unresolved import rather than
restored the way `ruu check` restores it.

Project-level problems `ruu check` stops on before it checks anything (a `ruu.caps.json` or a
`ruu.lock` it cannot read) are published at the top of the file, with the same `ruu: <message>` text
the command prints and no diagnostic code, because the command gives them none. The server takes no
`--allow`, so its capability diagnostics are what the policy file alone grants; a run with
`--allow=...` can report fewer.

Not supported: formatting through the server (use `ruu fmt`), code actions, renaming a struct field
or a method, and hover or definition on a name used only inside a macro expansion (positions inside
an expansion are the position of the macro use, docs/MACROS.md). A request the server does not know
gets a JSON-RPC "method not found" error.
