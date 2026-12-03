# Language server

`ruu lsp` runs a Language Server Protocol server on standard input and output. Point an editor's
LSP client at the command `ruu lsp` for files ending in `.ruu`.

| Feature | Behaviour |
| --- | --- |
| Diagnostics | Published on open, on every change and on save. They are the diagnostics `ruu check` prints for that file (parse, type, ownership and module errors), with the editor's unsaved text used instead of the file on disk. An error that lives in an imported file is published against that file. |
| Hover | A function (its signature), a struct, enum, trait or constant (its kind and name), a local (`let`, `var`, parameter, `for` variable, closure parameter or match-arm binding, shown as what it is and its type), or an expression that starts at the word (its checked type). |
| Go to definition | A local (`let`, `for` variable, parameter) goes to its declaration; a function, struct, enum, trait or constant goes to its declaration, in another file when it comes from an `import` (`lib::double`). |

| References | A local gives every use in its scope (the scope is exact: a shadowing binding in another block is not a use); a function, struct, enum, trait or constant gives its uses in the program, plus the declaration when the client asks for it. |
| Completion | Locals in scope, top-level items and keywords by prefix; the variants of an enum after `Enum::`; methods after `.`. Trigger characters are `.` and `:`. |

| Document symbols | `textDocument/documentSymbol` lists this file's top-level functions, structs, enums, traits and constants (flat list). |

After `.`, completion is filtered by the typed prefix.

Documents are synchronised in full on each change. The server re-checks the whole program for each
change, which is fine for the file sizes Ruu programs have today but is not incremental.

Not supported: rename, formatting through the server (use `ruu fmt`),
code actions, workspace-wide symbols, and hover or definition on a name used only inside a macro
expansion (positions inside an expansion are the position of the macro use, docs/MACROS.md). A
request the server does not know gets a JSON-RPC "method not found" error.
