# The error codes a `Result` carries

A std function that can fail returns a `Result`, and the `Err` side carries a code a program can read
and branch on (`match e { ... }` then `e.code`, or `core::error_message(e)` for the sentence). This page
lists the codes the standard library produces, grouped by the module that produces them.

The list is derived from the code that raises them, not from a registry: there is no central table in
the tree, and a code that is built by a helper rather than written as a literal will not appear in a
grep of the source. `binary::bad_base64` is the example - it is returned on every backend and is not
one of the literal sites - so treat this page as the shape of the space rather than a closed set.

| module | codes |
| --- | --- |
| `binary::` | `bad_hex`, `bad_base64`, `length` |
| `crypto::` | (failures come back as `none` from the optional-returning calls, not as codes) |
| `fs::` | `bad_path`, `io`, `not_a_dir`, `not_found`, `not_utf8`, `outside_root` |
| `io::` | `eof` |
| `json::` | `bad_decimal`, `bad_float`, `bad_value`, `wrong_type` |
| `net::` | `bad_url`, `closed`, `connect`, `denied`, `io`, `protocol`, `status`, `tls`, `too_large`, `unsupported_backend`, `unsupported_scheme` |
| `os::` | `no_cwd`, `denied` |
| `process::` | `denied` |
| `regex::` | `bad_handle`, `bad_pattern`, `failed`, `limit`, `out_of_memory`, `too_many` |
| `sql::` | `changes`, `exec`, `last_insert_id`, `open`, `prepare` |
| `time::` | `bad_format`, `out_of_range` |
| `zip::` | `bad_arg`, `bad_data`, `bad_handle`, `failed`, `out_of_memory`, `too_large`, `too_many`, `truncated` |
| `ffi::` | `bad_handle`, `close_failed`, `null_symbol`, `too_many_args` |
| `img::` | `bad_handle`, `encode_failed` |
| `std::` | `bad_alloc`, `bad_arg`, `bad_rounding_mode`, `bad_scale`, `div_zero`, `internal`, `out_of_range`, `overflow`, `timeout` |
| `test::` | `failed` |

## Which of these a program may branch on

Today: all of them, and that is a problem rather than a promise. Every code above is readable through
`e.code`, so a program can and will compare it against a literal, but nothing in the tree says which
codes are part of the language's contract and which are incidental. Three consequences worth fixing:

- **No code is marked stable.** A program that branches on `fs::not_found` is relying on a string that
  nothing promises to keep. Either the codes are a surface (and the page should say which are promised)
  or they are internal (and the page should say programs must not branch on them).
- **Module prefixes are not uniform.** Some failures carry their module's code (`fs::not_found`), others
  fall back to `std::bad_arg`, so a program cannot assume the prefix tells it where the failure came
  from.
- **The same code covers several failures.** `std::bad_arg` is used for a wrong-typed argument in
  several modules, so a program that wants to distinguish them cannot.

## A note on deriving this list

It came from the code that raises the codes (`std_err(...)` sites in `compiler/backend/llvm.js`, the
`BadArg` sites in `compiler/backend/runtime.js`, and the std modules). That method is incomplete by
construction, as `binary::bad_base64` shows: a code assembled by a helper is invisible to it. The
complete list is a property of behaviour, not of text, so a program that exercises each failure is the
only reliable way to enumerate it - and that is a test, not a page.
