# Backends

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

The front end (lexer, parser, checker, ownership pass, IR, optimizer) is shared. A backend
turns an optimized IR unit into something that runs. `ruu backends` lists them; anything a
backend cannot compile is refused with a located `E-BACKEND` diagnostic, never approximated.

## `interpreted` — the reference

Runs the optimized IR in this process. Covers every construct the checker accepts.
`ruu run` uses this backend, and it is the semantic ground truth the others are tested
against.

## `js` — ahead-of-time JavaScript

`ruu build <file> --backend=js --out=<dir>` writes `program.mjs` plus `ruu-runtime.mjs`.
The result runs on plain `node` with no Ruu installed, and needs only what node itself
provides: `node:crypto`, `node:fs` and `node:path`, on node 20 or newer.

This is the widest compiled target for a program that does not call C: `llvm` is wider in exactly
one direction, an `extern "C"` declaration, which `js` refuses with "needs the native llvm
backend ... JavaScript cannot call C libraries". It accepts structs, enums and `match` on every pattern
shape (guards may read the pattern's own bindings), tuples, fixed
arrays, decimals and money, floats, `Vec` through its native methods, references (`&T` and
`&mut T`, including field and index places), closures and function values, `?` and `?.`,
`unsafe` and `atomic` blocks, `requires`/`ensures` contracts with `old()`, interpolated
strings, and trait objects by value or by reference (one vtable per trait and implementing
type; a call whose static type is concrete stays a direct call). The `core`, `crypto`,
`string::`, `collections::`, `math::`, `binary::`, `json::`, `io::`, `fs::`, `time::` and
`testing::` natives are provided by the runtime.

A construct with no lowering is refused by name, with a located `E-BACKEND` that says which and
where (a range used as a value rather than in a `for`, for example). Match guards compile,
including a guard that reads the names its own pattern bound: such a `match` is emitted as a
labelled block that tests each pattern in order, binds, runs the guard, and leaves the block on
the first arm whose guard holds. A closure compiles whatever it captures, including a
`let`-bound local. Earlier revisions of this page listed the guard and that capture as refusals;
both are fixed in this tree.

A std native the runtime has no exact implementation of is refused the same way. The refusal
is a located `E-BACKEND` error naming the call, and nothing is approximated.

`fs::` in built artifacts is confined to the runtime current working directory by default.
Builds are relocatable: no source-directory sandbox path is embedded. An explicit
`ruu build --fs-root=PATH` bakes a root in; `RUU_FS_ROOT` overrides it at runtime.
`--fs-open` lifts confinement and ignores that override. For `ruu run` and `ruu test`,
the default remains the entry directory; `RUU_FS_ROOT` or `--fs-root` selects another root.
The checks are lexical, so a symlink within the root may point outside it.

### In a browser: `--target=html`

`ruu build <file> --backend=js --target=html --out=<dir>` writes one self-contained
`program.html` (about 130 KB, no server, no network). Open it in any current browser, including
on a phone, or from `file://`. The page has an input box (what `io::read_line` and
`io::read_all` read), an arguments box (`os::args()`), a Run button, the output (stderr in
red) and the exit code. Each Run loads a fresh copy of the runtime from a blob URL, so runs do
not share state. The same runtime file serves node and the browser: under node it loads
`node:crypto`, `node:fs` and `node:path` exactly as before; with no node it talks to the page
through `globalThis.ruuHost` and the node-only parts become stubs.

What differs in the browser, stated plainly:

- `net::` is refused in the browser build (and by name on `wasm`): no sockets.
- `img::` and `text::` are native (stb_image, FreeType/HarfBuzz/SheenBidi) and live on the llvm
  backend only: the browser build traps with `img::unsupported_backend` / `text::unsupported_backend`
  and the wasm backend refuses the call at build time with a located `E-BACKEND` naming it.
- `fs::` has no filesystem. Every `fs::` call fails with the code `fs::unsupported` (an `Err`
  for the `Result` functions, a runtime error for `fs::exists`, `is_file`, `is_dir`, `join`,
  `basename` and `dirname`, which return plain values). The build bakes no directory into the
  page.
- `crypto::` works for `utf8`, `to_hex`, `from_hex`, `sha256`, `hmac_sha256`, `hkdf_sha256`,
  `blake2b`, `argon2id`, `random_bytes`, `random_secret` and the `secret_*` helpers. These are
  pure JavaScript (Web Crypto is asynchronous and the runtime is not), checked byte for byte
  against node's crypto in the tests; random bytes come from `crypto.getRandomValues`.
  `sha512`, `sha3_256`, the two AEADs and `ed25519` stop with a runtime error naming
  `crypto::unsupported`.
- `os::args` and `os::env` are granted on the page (see `--cap` in docs/REFERENCE.md); `os::env` always reads an empty environment, `os::exit` ends the run and shows the code.
- A program that never returns (a long loop) freezes the page, as any script would; there is no
  worker or timeout.
### Web UI: pages you can tap

A page-building program binds the host with `extern "js"` declarations (`extern "js" fn
ui_create(tag: string) -> int32;`, types limited to bool, string, int32, uint32, int64, float64, unit,
plus callback parameters of type `fn()` and `fn(string)`). The html page installs the host
functions from `compiler/backend/ui_host.js`; elements and canvases are int32 handles, and
handle 0 is the page's UI area:

- DOM: `ui_create`, `ui_append`, `ui_remove`, `ui_clear`, `ui_set_text`, `ui_set_attr`,
  `ui_set_style`, `ui_set_value`, `ui_get_value`, `ui_set_checked`, `ui_get_checked`,
  `ui_focus`, `ui_on_click(h, fn())`, `ui_on_input(h, fn(string))`, `ui_width`, `ui_log`.
- Canvas: `cv_create(w, h)`, `cv_clear`, `cv_fill_style(css)`, `cv_fill_rect`,
  `cv_stroke_rect`, `cv_line`, `cv_fill_text(s, x, y, px)`, `cv_text_width`,
  `cv_draw_image(url, x, y, w, h)` (draws when the image has loaded), `cv_on_click(fn())`
  with `cv_click_x` and `cv_click_y` giving the tap in canvas units.

The int64 ABI sends BigInt to JavaScript and accepts BigInt or safe-integer Number
returns. Unsafe or fractional Numbers are rejected. Host strings must contain no NUL
or lone UTF-16 surrogate. Extern functions must be called directly, not stored as values.

A bad handle or a handler that traps prints the error on the page's output and the page keeps
working. `examples/ui/widgets.ruu` is a small library on top (`page`, `text`, `button`,
`input`, `row`, `canvas` and drawing helpers), and `examples/ui/ui_demo.ruu` is a demo with a
counter, a greeting box and a tap-to-draw canvas. A page that calls `ui_` functions starts by
itself, hides the input boxes and shows Restart instead of Run. `ruu run` has no page: a `ui_`
call there stops with `extern JS functions require the JS backend`.

- Everything else (the language, `string::`, `collections::`, `math::`, `json::`, `time::`,
  decimals) is the node runtime's code, unchanged.

### In a browser, from the wasm backend: `--backend=wasm --target=html`

`ruu build <file> --backend=wasm --target=html --out=<dir>` writes one self-contained
`program.html` that embeds the compiled `program.wasm` as base64 and runs it with a small WASI
shim, so it needs no server and no node. The page has an Input box (stdin), an Arguments box
(argv), a Run button, the output (stderr in red) and the exit code line. Each Run makes a fresh
instance. Because it is the same wasm the host build produces, behaviour matches the `wasm`
backend; a program the wasm backend refuses is refused here too. The file calls (`fs::`) have no
filesystem in a page. Compare with the js html target above, which ships the JavaScript runtime
instead of a compiled module.

## `llvm` — native executables through LLVM IR

`ruu build <file> --backend=llvm --out=<dir>` writes three files:

- `program.ll` — the program lowered to textual LLVM IR;
- `program.o` — the object file `zig cc` assembles from it;
- `program` — a native executable for this machine, linked against a small C runtime.

### Toolchain

The assembler and linker is the clang inside the zig distribution. One download, no
package manager:

    cd /tmp && mkdir -p tc && cd tc
    curl -sL -o zig.tar.xz https://ziglang.org/download/0.17.1/zig-x86_64-linux-0.17.1.tar.xz
    tar xf zig.tar.xz        # about 55 MB

The backend looks for `zig` in this order: `$RUU_ZIG`, then `<dir>/zig` in every directory on
the `PATH`, then `<repo>/zig/zig` in a checkout or `<install>/zig/zig` in a standalone
distribution (a zig distribution unpacked beside `lib/`). There is no other fallback: unpacking
zig at `/tmp/tc/zig-x86_64-linux-0.17.1/` does not make it found unless you point `RUU_ZIG` at it
or put it on the `PATH` (docs/INSTALL.md has the three ways). `ruu backends` and `ruu build` both
report honestly when none of them exists.

### What it accepts

- functions and calls, recursion, const bindings of literal values, generic instances
  (monomorphised upstream);
- let/var, tuple destructuring, assignment and compound assignment, if/else as statement
  or expression, while, loop, for over a range or a fixed array, break, continue, return;
- `async fn` and `await` in the int64 subset `docs/REFERENCE.md` describes: a call to an async
  function builds a lazy task, and `await` runs it on the calling thread. There is no scheduler
  and no parallel execution behind it, so the order of side effects is the order of the awaits,
  the same as the interpreter and `js`. `async fn main()` is allowed; the task is built and
  awaited before `main` returns. The structured task extension
  (`concurrent::start_int64`, `task_result`, `cancel_task`) is refused here (below);
- integers up to 64 bits (int8..int64, uint8..uint64) with the interpreter's checked
  semantics, bool, string, unit;
- `reflect::variant_name` and `reflect::field_names` (an enum or struct value whose static type is known; same names and order as the interpreter);
- `net::http_get` and `net::http_post` (native, Linux and macOS: POSIX sockets, http only, hosts from `--net-allow` baked in at build time; same bytes, codes and messages as the interpreter);
- `proof` and `verified` (byte blocks; `crypto::prove`, `verify_proof`, `verified_payload`, `proof_to_bytes`, `proof_from_bytes`, in aggregates);
- `secure_id` (held as its 32 hex characters; `crypto::secure_id`, `crypto::secure_id_parse`, `==`, `to_string`, in aggregates);
- `timestamp` (UTC milliseconds in an int64: `as` to and from `int64`, comparisons, `to_string`, in aggregates);
- structs by value, with invariants enforced on build and on field write; enums with
  payloads; match on enums, integers, bools and strings, including guards, or-patterns,
  range patterns and nested patterns (a literal, a variant, a tuple or a name inside a variant payload or a tuple element, to any depth; tests run left to right and a payload is read only after its tag matched); (a guard here may read the names its pattern bound; so may `js`); tuples; fixed arrays with bounds-checked indexing;
- `Vec<T>` through its native methods (`Vec::new`, `Vec::from`, `push`, `insert`, `remove`, `len`, indexing),
  with the interpreter's value semantics;
- references (`&T`, `&mut T`, including method receivers);
- optional types: `?T`, `none`, `??` and `?` on an optional;
- methods and `impl` blocks: `&self` and `&mut self` methods, calls chained through fields,
  trait impl methods called directly, and `?.` method calls on an optional, where a `none`
  receiver skips the call and its arguments;
- float32 and float64 as IEEE-754 doubles, with the interpreter's exact semantics:
  every float32 operation rounds through single precision, NaN never equals anything,
  and to_string prints the shortest round-trip form JS would (integers with one
  decimal, exponential notation outside [-6, 20]). Casts from floats truncate and
  trap like the interpreter ([cast] for non-finite, [overflow] out of range);
- exact decimals and money, including casts to and from integers and div_round with all
  seven rounding modes;
- string concatenation and comparison; the print, to_string and len builtins;
- assert and verify;
- these std natives, each checked byte for byte against the interpreter by
  tests/std_llvm.test.js (on llvm and wasm) and listed in STD_NATIVES in the backend:
  math (abs_int, abs_float, sqrt_float, sign_int, min_int, max_int, min_float, max_float, clamp_int, pow_int,
  is_even, is_odd, gcd, lcm, div_floor, div_ceil, div_trunc, div_euclid, rem_trunc,
  rem_euclid, div_rem, sign_decimal, decimal_scale, decimal_is_zero, decimal_is_negative,
  abs_decimal, min_decimal, max_decimal, decimal_compare, decimal_add, decimal_sub,
  decimal_abs_diff, decimal_format, decimal_rescale, round_dec, trunc_dec, decimal_div,
  decimal_parse),
  string (repeat, replace, replace_all, pad_left, pad_right, contains, starts_with, ends_with, is_empty, char_len, byte_len, count, trim,
  trim_start, trim_end, reverse, find, rfind, chars, split, lines, slice, parse_int,
  parse_float, compare, to_upper, to_lower; the operators < > <= >= on strings use compare,
  UTF-16 code-unit order like the interpreter), collections (len, is_empty, contains_int,
  contains_string, count_int, sum_int, sort_int, unique_int; and for Vec of int or string only:
  reverse, concat, get, slice, index_of_int, index_of_string, min_int, max_int, sort_string,
  unique_string), crypto on bytes and secret values (from_hex, to_hex, utf8, sha256, sha512,
  hmac_sha256, secret_from_bytes, secret_copy, secret_len, secret_eq, reveal; `unsafe` is a plain block, as in
  the interpreter; SHA-256 follows FIPS 180-4 and is checked against the interpreter on
  inputs of 0 to 400 bytes and the padding boundaries, SHA-512 on empty, single-block,
  padding-boundary and multi-block inputs, and hmac_sha256 (RFC 2104 over that SHA-256) on
  short, exactly block-size and hashed-down keys, on an empty message and on secret keys) and core (is_none, is_ok, is_err, clone, error_code, error_message,
  unwrap_or, ok, err; ok and err build a Result whose Ok type comes from the argument), a `fn main` that returns a value (`-> int32` or any integer type: the value masked to 0..255 is the exit code; `-> Result<...>`: an Err prints `error: <code>: <message>` on stderr and exits 1; any other return type exits 0, like the interpreter), core::type_name, equal, to_int, to_float, to_bool (for ints, floats, bool, strings and other statically typed values; a decimal, an optional or a reference argument is refused) and or_else (optionals), testing (eq_int, eq_string, eq_bool, eq_bytes, eq_decimal, check, fail, describe, passed, require: same messages as the interpreter, strings shown like JSON.stringify; testing::eq over any statically typed value is lowered with the interpreter's failure text; it is refused for a top-level optional, a decimal against a money value, and a uint64 against a 128-bit integer; inside a struct, tuple or Vec an optional compares and prints like the interpreter; to_string, print and == work on all three, alone or inside a struct, tuple, Vec or enum, and give the interpreter's text, for example `Map { keys: [a, b], values: [1, 2] }`), math::decimal_mul (a product scale past 38 traps with the interpreter's std::bad_scale message), math::rounding_modes, collections::sort_decimal (stable), all 20 binary::* functions (same error codes and messages; differences: binary::zero over 1073741824 bytes and binary::repeat past 16 MiB trap with a located message; binary::to_utf8 of bytes holding a NUL is an Err carrying std::nul_in_string, the same code and sentence as the interpreter), os (args, env, exit: args are the process arguments after the program name, env reads the process environment, exit flushes stdout and ends the process; on the wasm backend the harness forwards node's arguments and environment, the variable RUU_CWD is the harness's own, and os::exit is refused for the Android target because the program is a library inside an app), string::is_alphabetic, is_digit, is_alphanumeric, is_whitespace, is_uppercase, is_lowercase and is_punctuation (code point tables read out of the JavaScript engine's own Unicode data, regenerated and compared by tests/std_unicode_case.test.js), string::format_int (the width counts the sign; a width past 1048576 traps with std::out_of_range "width is too large", the same cap and message as the pads, on the interpreter, js, llvm and wasm), collections::map and collections::filter (a closure or a top-level fn as the function; a top-level fn used as a value becomes a one-slot closure block; the function is called on a copy of each element, like the interpreter; a generic fn as a value is still refused), collections Map, StrMap and StrSet (smap_new, smap_len, smap_set, smap_get, smap_has, smap_remove, smap_keys, smap_values, smap_pairs, smap_merge work like the map_ ones with string values; map_new, map_len, map_set, map_get, map_has, map_remove, map_keys, map_values, map_pairs, map_merge, set_new, set_len, set_add, set_has, set_remove, set_items, set_union, set_intersect, set_difference, set_is_subset; both are immutable blocks kept in key order, every update copies, so they suit small maps; the readers take &Map and &StrSet, so a read copies nothing; keys compare in UTF-16 order like the interpreter), string::join, and fs (read_text, read_bytes, read_range, write_text, write_bytes, append_text, exists, is_file, is_dir, size, list_dir, create_dir, create_dir_all, remove_file, remove_dir, rename, join, basename, dirname; the root is runtime cwd by default, overridden by RUU_FS_ROOT or explicitly baked with `--fs-root=DIR`, or none with `--fs-open`, and the check is lexical like the interpreter's, so symlinks inside the root are followed; error codes and messages match the interpreter except the text of `fs::io` errors, which carries the operating system's wording, with one exception: remove_dir on a non-empty directory is matched word for word; a file with a NUL byte makes read_text return an Err carrying std::nul_in_string; on the wasm backend the harness gives the module the whole filesystem and the working directory, and node's own permissions apply; the Windows llvm target implements the same calls over the UCRT (`_stat64`, wide `CreateFileW`/`GetFinalPathNameByHandleW` for realpath, `_mkdir`, `_unlink`, `_rmdir`, `rename`, `_chmod`): paths cross the boundary as UTF-16, there is no `lstat` so a symlink to a directory looks like the directory, comparisons stay case-sensitive so a case-insensitive filesystem can only make an `exists` check say true where Linux would say false, and the process locale is set to UTF-8 at startup; the Android target builds them against bionic's own declarations. Both targets are build- and link-verified only: no Windows or Android machine ran them here) and io (print, print_line, eprint, eprint_line, read_line, read_all; stdin is read once and decoded as UTF-8 the way the interpreter does, invalid bytes become U+FFFD; a NUL byte in stdin is an Err carrying std::nul_in_string, on every backend) and time (now_millis, now_unix, format_iso, parse_iso, format_date, format_time, format_month_name, weekday, diff_millis, add_millis, days_between, is_leap_year, days_in_month; checked against the interpreter on 30000 random instants and on the year 0000 and 9999 edges; format_*, weekday, diff_millis, days_between and is_leap_year trap with time::out_of_range on an instant outside year 0000 to 9999, where the interpreter returns an Err in a plain slot). to_upper and to_lower use case tables generated from the JavaScript engine
  (compiler/backend/gen_unicode_case.mjs); tests/std_unicode_case.test.js fails if the
  engine's Unicode data no longer matches the checked-in tables, but only on a node with the
  same Unicode version as the tables (the file's header records it). On another version, for
  example node 20 against tables generated on node 22, the test is skipped with a message. The
  interpreter and the js backend use the running node's own case mapping, so on an older node
  they can differ from the llvm and wasm tables for characters added in newer Unicode versions. Decimal natives are arbitrary precision on every backend. pow_float is lowered: it is defined by one algorithm, a port of fdlibm's e_pow.c (std/fdpow.js on the interpreter and js backend, fp_pow in C on llvm and wasm, no fused multiply-add), so its result is the same on all four backends and on any node version; it differs from the running engine's Math.pow in the last digit on about 4 in 100 random inputs and is within 2 ulp of it. A result that is not finite traps [std] std::range. replace and replace_all with an
  empty pattern, and pad_left and pad_right with a fill that is not exactly one code point,
  trap (std, located) on llvm and wasm, exactly where the interpreter and the js backend now
  trap them. pad and format_int widths above 1048576 trap the same way (std::out_of_range, "width is too large") on all four backends. Good input matches the interpreter byte for byte.
  A failed allocation in the llvm and wasm runtime traps with "[std] out of memory" (located as
  `<runtime>:0:0`) instead of storing through a null pointer. A wasm module is linked with 512 MiB of
  initial memory and a 2 GiB maximum: node on the build machine crashed with SIGSEGV when a program
  touched tens of megabytes of memory grown from the small default, so reading a 20 MB stdin with
  io::read_all killed the process; with the larger initial memory it runs. Memory past 2 GiB is a clean
  out-of-memory trap. The js backend runtime now matches the interpreter for ed25519_verify (small-order
  keys and R, non-canonical S and encodings are rejected), hkdf_sha256 with length 0, and the seed trap text.
  `shield let` is lowered: the secret is wiped at every scope exit and kept only when the value
  leaves the scope by return. The other
  crypto natives: argon2id, aead_seal, aead_open, sha3_256, blake2b, random_bytes and random_secret are lowered, and so are hkdf_sha256 (RFC 5869 over the HMAC above) and ed25519_public, ed25519_sign and ed25519_verify (RFC 8032, strict like the interpreter: non-canonical y, x = 0 with the sign bit, S not below L and small-order points are refused; checked against the RFC 8032 test 1 to 3 seeds and against the interpreter on generated keys and messages). The field arithmetic is the 16-limb integer form, written without secret-dependent branches in the scalar loop, but it is not audited and no side-channel claim is made. ed25519_generate needs entropy, like random_bytes and random_secret: BCryptGenRandom on Windows, getentropy on wasm, /dev/urandom elsewhere; the Windows and Android paths are build-verified only. aes_gcm_seal and aes_gcm_open (AES-256-GCM, 12-byte nonce, 16-byte tag appended, same shape as aead_seal and aead_open) are lowered too: table-lookup AES and bit-by-bit GHASH, not constant time, matched against the interpreter and against Node's own aes-256-gcm; a bad key or nonce length traps with the interpreter's text, a tag mismatch or an input under 16 bytes gives none.
  A from_hex trap carries the call's line and column on every backend.
  Every other std function is refused.

### What it refuses, and why

`core::clone` of an optional that holds an aggregate used to be refused here on llvm and wasm. It
builds and prints on all four backends since 29 December 2026; the deep clone gives the optional its
own box with the payload cloned into it, and null stays null. `tests/optional_clone/` holds the
fixtures that would catch a shallow copy handing back an alias.

- a `Vec` or a fixed array of int128/uint128. A 128-bit value inside a struct, tuple, enum
  payload or optional is lowered: its slot holds a pointer to a 16-byte cell the aggregate
  owns, and a clone copies the cell;
- a closure that captures a shielded local. A closure can capture a 128-bit local or
  parameter, by reference or with `move`: the capture cell is 16 bytes;
- on the Android target, `os::exit` (the program is a library inside an app);
- a standard-library call this backend has no lowering for: refused with a located diagnostic
  that names the call. This bullet deliberately names no construct, because there is no list to
  keep: the diagnostic is the enumeration, and a call that gains a lowering stops being named by
  it. The `concurrent::` bullet below is the family that is named and measured, and
  `tools/refusal-sites.mjs --measure` builds every case the tree carries.
- `concurrent::start_int64`, `concurrent::task_result` and `concurrent::cancel_task`: the
  structured task extension is refused with a located `E-BACKEND` naming the call, even though
  plain `async`/`await` is lowered. Overlapping tasks and cancellation need a scheduler this
  backend does not have.
- abs_float, sqrt_float and repeat are declared to return a plain float64 or string. On
  bad input (a non-finite or negative argument, a result over 1 Mi code points) the call
  traps at the call site with kind [std] on every backend, instead of handing back a
  value that is not a float or a string. The same holds for the time natives that read an
  instant and return a plain value (format_iso, format_date, format_time, format_month_name,
  weekday, diff_millis, days_between, is_leap_year): an instant outside 0000..9999 traps
  with `time::out_of_range` in the interpreter and in js, where both used to hand back an
  Err Result in a string or bool slot. Every other std function with a plain return type
  (math::decimal_mul, string::format_int, json::float, json::obj, json::get, json::at,
  binary::repeat, binary::zero) traps the same way, on both. Whether the llvm and wasm runtimes trap the same way
  was not exercised without zig.

Two things this page used to list as refusals are lowered now, and a probe program for each
was run through the code generator on this tree: a trait object by value (and comparing two
of them), and `Result<T>` where `T` is a user enum.
`conformance/programs/63_trait_objects_by_value.ruu` builds and runs on all three compiled
backends in the recorded matrix. Two more are refused before the backend sees them, by the
checker, so they are not `E-BACKEND` diagnostics: an operator that mixes a 128-bit and a
64-bit operand without a cast (`E0201`), and a generic function used as a value (`E0100`).

`string::to_upper`, `string::to_lower` and `string::compare` are lowered: the case tables are
generated from the JavaScript engine by `compiler/backend/gen_unicode_case.mjs` and checked
by `tests/std_unicode_case.test.js`, and `string::compare` orders by UTF-16 code unit, as the
interpreter does.

### json

`json::` on llvm and wasm: null, bool, int, float, str, arr, obj, stringify, stringify_pretty, kind,
is_null, as_int, as_float, as_string, as_bool, array_len, object_len, object_keys, get, at and
parse. A JsonValue is a three word block; the third word holds the source text of a float that a
float64 would lose ("79.50"), as the interpreter keeps it, and stringify prints that text.
Parse errors carry the interpreter's codes and messages, with offsets counted in UTF-16 code
units. json::decimal keeps the decimal's exact text in the hidden third word, so it prints back digit for digit, and json::as_decimal reads that text (or the float's own shortest text), with the interpreter's json::bad_decimal and json::wrong_type errors. Differences: a string holding `\u0000` or a
lone surrogate escape makes parse return `Err` with code `json::unsupported` (a C string cannot
hold NUL); json::float of a non-finite value and json::obj with unequal lengths or duplicate keys
trap at the call site with a located message; json::get and json::at on the wrong kind return
none. A match or if that ends an arm block and has no value is lowered as a statement.

### sqlite

`sql::` on llvm only: open, close, exec, prepare, bind_null/int/float/text/bytes, step, reset,
finalize, changes, last_insert_id, errmsg, column_count, column_name, column_type, column_int,
column_float, column_text, column_bytes, libversion, plus clear_bindings. The engine is the
vendored SQLite amalgamation (`compiler/backend/vendor/sqlite/`, public domain), compiled by
`build.sh` into `libsqlite-host.a` and `libsqlite-android.a` with zig cc (Android: freestanding
against the hand-written bionic shim headers, like the runtime's own Android path; musl is not
used because its struct stat layout differs from bionic's). A build that calls any `sql::`
function links the matching archive; a target with no archive fails the build with a named
error that says to run build.sh, before any link error. `import sqlite;`
(`compiler/stdruu/sqlite.ruu`) is the intended surface: Db/Stmt handles, a Value enum, rows
with named columns, query_into to your own struct type, query_maps for dumps, and a
transaction helper that commits on Ok and rolls back on Err. Paths go through the same fs
sandbox as fs:: (`:memory:` passes through). THREADSAFE=0: a handle is process-local, like
every other handle in the runtime. The interpreter and the js backend answer every `sql::`
call with `Err(sql::unsupported_backend)`; the wasm backend refuses the program at build
time (wasm cannot call C libraries).

### Cross targets

`ruu build --backend=llvm --target=<t>` builds for another machine; omitted, `--target` is
this one. The IR carries no triple, so the same program.ll is retargeted by `zig cc
-target`, and the C runtime (ruu_rt.c) is recompiled for that target by the same zig.

| `--target` | zig triple | artifact |
|---|---|---|
| `aarch64-linux-android` (`android`) | aarch64-linux-android | `libprogram.so`, a shared object with a JNI entry point |
| `x86_64-linux-android` (`android-x86_64`) | x86_64-linux-android | the same, for an x86_64 emulator image |
| `x86_64-windows` | x86_64-windows-gnu | `program.exe` (PE32+) |
| `aarch64-linux` | aarch64-linux-musl | static `program` (Raspberry Pi class) |
| `armv7-linux` | arm-linux-musleabihf | static 32-bit `program` |
| `x86_64-linux` | x86_64-linux-musl | static `program` |
| `x86_64-macos` (`x86_64-darwin`, `macos-intel`) | x86_64-macos | Mach-O `program` (Intel) |
| `aarch64-macos` (`aarch64-darwin`, `macos-arm64`) | aarch64-macos | Mach-O `program` (Apple Silicon) |

What changes in the runtime for a non-host target:

- Linux targets use musl, linked statically, so the binary runs on any kernel of that
  architecture with no libc to match. Windows links mingw-w64 and the UCRT. The macOS
  targets take the POSIX runtime path (threads, fs and net included) and record a load
  command for `/usr/lib/libSystem.B.dylib`, which every macOS installation provides;
  `--lto` is not supported for macOS (lld's Mach-O link cannot do it through zig).
- armv7 has no `__int128`; the runtime is compiled with `__int128` spelled
  `_BitInt(128)` (same 128-bit integer, via compiler-rt). Behavior is identical.
- Android: zig ships no bionic headers or stubs, so the runtime is compiled against
  hand-written declarations of the few libc functions it uses (malloc, memcpy, strlen,
  strcmp, strcpy, snprintf, strtod, atoi, _setjmp, longjmp, __android_log_write). The
  library records DT_NEEDED on libc.so, libm.so and liblog.so, which the device satisfies;
  zig's compiler-rt is linked statically for the 128-bit helpers bionic lacks. `print`
  goes to logcat (tag `ruu`) because an app has no stdout. A trap logs its message at
  ERROR priority and unwinds, so the host app is never killed: `run()` returns 0 or 1.
  Entry: `static native int run()` on the class given by `--jni-class` (default
  `dev.ruu.Program`), plus the plain C symbol `ruu_run`. Load with
  `System.loadLibrary("program")`. Segments are aligned to 16 KB for Android 15+.
- Two Android ABIs, `aarch64-linux-android` and `x86_64-linux-android`, and one APK carries
  both: `lib/arm64-v8a/libprogram.so` and `lib/x86_64/libprogram.so`. That is what lets the
  same APK install on a phone and on an x86_64 emulator image; before the x86_64 library
  existed an x86_64 image ran the APK only through Google's ARM translation layer, and a
  `google_atd` image (no translation layer, no launcher to ANR) refused it with
  `INSTALL_FAILED_NO_MATCHING_ABIS`. There is no flag for it: both libraries always ship,
  arm64 first, and no flag turns it off. `ruu build android` refuses `--cap` and `--jni-class` by
  name rather than ignoring them: an app has no command line, so its capability policy is fixed,
  and the wrapper's dex calls one fixed class (docs/ANDROID.md has both messages). The
  vendored C archives are per ABI - `lib<name>-android.a` is arm64 and
  `lib<name>-android-x86_64.a` is the emulator's, built by the same `build.sh` in
  `compiler/backend/vendor/` - and a checkout that has only the arm64 ones still builds the
  arm64-only APK it built before, saying so on the command line.
- `--backend=wasm` only builds wasm32-wasi and refuses any other `--target`.

What is verified, and what is not: every artifact is checked by its own headers in the
tests. The aarch64-linux and armv7-linux binaries were also run under qemu-user and
matched `ruu run` on every program the backend accepts. The Windows .exe, the Android
.so and both macOS executables have not been run: no Windows, Android or macOS runtime
was available when this was written. Running a macOS artifact to confirm its behavior
needs a Mac; until one runs it, treat the macOS targets as build-verified only.

### How the runtime works

Scalars are one 64-bit word: integers as their bit pattern, bool as i1, floats as
doubles (float32 rounds through single precision after every operation), strings as
pointers to immutable NUL-terminated UTF-8. Aggregates (structs, enums, tuples, arrays)
are pointers to heap blocks of 8-byte slots: fields in declaration order, an enum's tag
in slot 0 with payloads from slot 1. Value semantics match the interpreter exactly:
aggregates are deep-copied where the interpreter clones (let/var init, assignment, call
arguments, literal elements, pattern and loop bindings), so a copy never aliases its
source. Decimals are 32-byte heap blocks { i128 unscaled, i64 scale, i64 money }; a value past 128 bits keeps its digits in a heap limb array instead (flag in the money word).

The generated `program.ll` keeps locals in allocas and calls into `ruu_rt.c` (embedded in
`compiler/backend/llvm.js`, written next to the build) for everything with language
semantics:

- `ruu_rt_intop` mirrors the interpreter's checked arithmetic operator for operator,
  computing in 128-bit and trapping — with the same messages and `[kind]` tags, and with
  the source's line and column — on overflow, division or remainder by zero, and shifts
  outside the type's width. A trap prints to stderr and exits 1, as `ruu run` does.

The trap position is part of the contract: every backend reports the same line and column as
`ruu run`, and `ruu run` and `js` also print the same file, the path relative to the working
directory, however the file was named on the command line. `llvm` and `wasm` do not yet: their
traps carry the path the build recorded, which is absolute when the build was given an absolute
path. Until that is fixed, compare the line and the column rather than the whole line.
`examples/bank.ruu` traps at 13:16 and `examples/shapes2.ruu` at 13:44 on every backend. The
differential tests compare stdout, the exit code and the trap's line, column and message:
`node conformance/run.js` parses the trap and ignores the path, and
`tests/backend-llvm.test.js` and `tests/backend-llvm-stdlib.test.js` compare the whole stderr line
when both sides are built and run from the same directory: `sameAll`, which each file carries, is
that comparison.
- `ruu_rt_f64_to_string`, `ruu_rt_f64_to_int` and `ruu_rt_dec_to_f64` carry the float
  semantics: shortest-round-trip formatting that matches JS `String(v)` (including NaN,
  Infinity and -0 printing as 0.0), truncating casts with the interpreter's trap
  messages, and decimal-to-float as `Number(u) / 10^s`.
- `ruu_rt_cast` and `ruu_rt_neg` range-check conversions and negation against the target
  type; `ruu_rt_check_index` raises the interpreter's `index N out of bounds for
  length L` bounds trap; struct invariants re-run after every field write;
- decimal operations (`ruu_rt_dec_op`, `ruu_rt_dec_cmp`, `ruu_rt_dec_to_string`,
  `ruu_rt_div_round`, the cast helpers) implement the interpreter's exact-decimal
  semantics, including banker's rounding on `/`-free division paths and every div_round
  mode. The unscaled value is arbitrary precision, as in the interpreter: small values use the inline 128-bit form and wider ones switch to a limb array, so every value agrees with the interpreter;
- `ruu_rt_concat`, `ruu_rt_streq`, `ruu_rt_len`, `ruu_rt_print` cover strings. Length
  counts code points, as the interpreter does. Heap blocks are freed by the lowering's free
  pass for the shapes `docs/STABILITY.md` lists and measured with `tools/leak-check.mjs`. The
  last two shapes that leaked, a `Vec` of `Vec` and a `Vec` passed to a closure, are freed on the
  current tree (before and after in `docs/STABILITY.md`); any shape the pass does not cover is
  still unmeasured.

Generated code allocates through `ruu_rt_alloc` rather than calling libc malloc
directly, so the same `program.ll` assembles on 64-bit native targets and on wasm32,
where libc's malloc takes a 32-bit size.

On a wasm build with `RUU_WASM_GC=1` the allocator is an arena with a free list and `free`
is renamed to it. Two consequences for anyone reading a result from that configuration.
A double free does not abort there: it puts one block on the free list twice and hands the
same address to two live objects, so a wrong ownership decision shows up as silent aliasing
rather than as a crash, and "no abort" does not mean "no bug". And the rename is placed
after the allocator's own function bodies on purpose, because the fallback that hands a
foreign pointer (a static string) to libc `free` would otherwise recurse into itself;
`tests/gc_free_define_order.test.js` pins that order. Neither effect is visible in a native
build, which is where every row in this repository is measured.

### Proof

`tests/backend-llvm.test.js` and `tests/backend-llvm-stdlib.test.js` compile every example and a
set of probe programs, runs the native binaries, and asserts stdout, stderr (trap message and
position) and exit status equal `ruu run`'s on the same file — including the programs whose only
correct outcome is a trap.

They were one file until it grew past what a per-file cap could give a verdict on: a run that times
out returns no verdict, and no verdict cannot be told apart from a hang. The cut is by subject, so a
reader looking for where a row lives can find it:

- `tests/backend-llvm.test.js`, 66 tests — the language's own codegen: artifacts and the
  no-toolchain run, integers, arithmetic, casts and shifts, strings, control flow and recursion,
  structs and invariants, atomics, branches, optionals, enums, tuples, `Vec`, generics, floats,
  decimals, contracts, `?`, traits and trait objects, closures, the subset refusals, and the
  cross-target artifact headers.
- `tests/backend-llvm-stdlib.test.js`, 14 tests — a std module or a runtime native as the subject:
  `crypto::` (sha512, hmac_sha256, argon2id, sha3_256, blake2b, chacha20-poly1305, aes-256-gcm),
  `math::pow_float`, the `wasm::` framebuffer, the per-target `img::`/`text::` archives, `shield
  let`, `len` of a `bytes` value, and a `Map`/`StrMap`/`StrSet`.

The two together are the rows the one file had: the same 80 tests, moved verbatim. `node conformance/run.js` compares all three backends the same way across every
program in `examples/` (18) and `conformance/programs/` (224).

What is verified without a zig toolchain: the code generator in this file lowers all 231 programs
of the recorded matrix (run on this tree, no refusal). The tree holds 242 programs (18 examples and
224 conformance programs), so the 11 added since that run have not been through this check. What is
verified only with zig: that the
artifacts assemble, link and behave — `conformance/MATRIX.md` in this tree is that run: 231
programs, 693 cells, 693 PASS, 0 refused, 0 mismatch.

## `wasm` — WebAssembly (wasm32-wasi) through the same lowering

`ruu build <file> --backend=wasm --out=<dir>` writes `program.ll`, `program.wasm` and
`program.mjs`. The module is produced by the llvm backend's code generator, assembled
and linked by `zig cc -target wasm32-wasi` with the same C runtime, so the accepted
subset, the checked arithmetic and the trap messages are exactly the llvm backend's.

`node program.mjs` runs the module on node's built-in WASI implementation
(`node:wasi`, node 20+, currently behind an experimental-warning notice). Stdout, stderr
and the exit code pass through unchanged. The generated IR emits a `__main_void` alias
because the WASI C runtime enters through it. `tests/backend-wasm.test.js` replays every
conformance program the backend accepts and compares it against `ruu run`.

### The `program.mjs` harness

`program.mjs` is a small host, and every wait in it is bounded. A host that can wait for ever
turns a program bug into a job that never finishes with an empty log, which is the hardest kind
of failure to read:

- Writing to stdout or stderr retries a short write, `EAGAIN` or `EINTR`, but a write that makes
  no progress for 2000 retries (about two seconds) throws, naming the fd, the offset and the
  length. Before that bound, a write that stopped advancing spun in `Atomics.wait` for ever: the
  program looked as if it had blocked inside `fd_write`, with everything it had printed already
  written out.
- The program runs in a worker thread and the parent forwards its output, with the same bound on a
  write that makes no progress (it used to spin with no wait at all, a busy loop in the parent).
  After the worker exits the parent waits at most 500 ms for the two streams to close: a worker
  killed by a signal can leave them open, and an unbounded wait there hangs the parent, not the
  program.
- The exit code is the worker's, and 1 when the worker was killed by a signal. Node reports an
  undefined code for a signal and an undefined `process.exitCode` means success, so a crashed
  program used to exit 0 having printed nothing - a wrong answer that reads like a clean run.
- A stdout whose reader goes away ends the run with 141 (128+SIGPIPE) and nothing on stderr, in
  every harness and in the interpreter and the native backend, so a pipeline sees one exit status
  whichever backend built the program. A closed stderr is ignored. `tests/epipe_exit.test.js`
  holds all four backends to that. Which errno counts as a closed reader (EPIPE, ECONNRESET,
  ERR_STREAM_DESTROYED) is defined once, in `compiler/backend/pipe_gone.js`; the js runtime and the
  wasm harnesses are emitted text, so they carry that function's own source instead of a copy of
  the list, and `tests/pipe_gone.test.js` checks the predicate and the inlining.
- `RUU_WASM_TRACE=1` writes every host import and the wasm memory size to stderr before the call
  and again when it returns. The enter line names the import; the missing done line is what proves
  a stall was inside it rather than after it.
- stdin comes from the process's own stdin; a harness run under a test writes the child's output
  to files rather than pipes when it needs the bytes a crash would otherwise take with it
  (`tools/wasm-crash-probe.mjs`).
- Reading stdin and writing stdout are both done by the harness, not left to `node:wasi`. Node's
  WASI keeps its own view of the wasm memory, and a program that grows the heap while a read is
  in flight (20 MB of stdin at the default 32 MiB initial memory) left that view stale: the host
  died with `SIGSEGV` and printed nothing, and at a larger initial memory the same grow showed up
  as a hang instead. Both directions now build a fresh view from `memory.buffer` on every call,
  which is safe across a grow. `tests/wasm_harness_guards.test.js` reads 8 MB from a file and
  through a pipe to keep it that way.

### Memory sizing

A wasm build links with `-Wl,-z,stack-size=16777216` and `-Wl,--initial-memory=33554432`: a 16 MiB
stack inside 32 MiB of initial memory. The stack is the only reason the initial memory is not
smaller - wasm-ld places the stack inside the linear memory - and the heap grows on demand through
`ruu_wasm_take` and `memory.grow`.

These were 256 MiB and 512 MiB. On a hosted runner that reservation is what stalled the wasm lane:
with the old sizes 4 to 7 of 13 probe programs (and a varying set each run) stopped with no output
at all, and with these sizes 12 of 13 passed, the thirteenth being a real stdin bug that is now
fixed. A reservation that size is also reserved rather than committed - a child running a small
program shows about 17 MB of `VmRSS` - so the cost was never RSS; it was what node did with the
memory at instantiation on a machine under load.

The language's call-depth limit is 10000. At 16 MiB the stack covers that full depth with frames up
to about 1.6 KiB; a program with larger frames traps with `[stack]` and exits 1 rather than
crashing, which is the property `tests/wasm_stack_limit.test.js` holds: depth 4000 runs, depth 10001
traps cleanly. `RUU_WASM_STACK_MB` and `RUU_WASM_INITIAL_MB` raise both when a program genuinely
needs a deeper stack.

### Testing portable SHA-256

Run a native executable with `RUU_FORCE_PORTABLE_SHA256=1` to disable the
x86 SHA instructions for that process. No rebuild is needed. This switch only
disables acceleration, it never enables instructions unsupported by the CPU.
Other values keep normal CPU detection. WASM and non-x86 targets already use
the portable implementation. The runtime also accepts the C build definition
`RUU_FORCE_PORTABLE_SHA256` for builds that must always stay portable.

`tests/sha256_native_vectors.test.js` compares default dispatch and forced
portable dispatch against Node's SHA-256 on padding and block boundaries.

### Build modes and LTO

`ruu build --backend=llvm --mode=<debug|release|audit|hardened> [--lto]`. The default is `release`, and a build without `--mode` is byte-identical to the one before modes existed. The flags live in `compiler/backend/modes.js`; `tests/build_modes.test.js` builds each mode and checks the ELF with readelf.

| Mode | For | Optimization | Symbols | Extra protections |
|---|---|---|---|---|
| `release` | shipping | `-O1` runtime | stripped | the baseline below |
| `debug` | finding bugs | `-O0 -g`, frame pointers kept | kept (`.symtab`, `.debug_info`) | the baseline below |
| `audit` | running a program under test | `-O1 -g` | kept | `-fsanitize=undefined` as traps in the C runtime, stack protector on every function; `ruu build` first runs `ruu audit` and refuses to build on any warning or error finding |
| `hardened` | shipping with more checks | `-O1` | stripped, no build-id (same source gives the same bytes) | `-fstack-protector-all`, `-fstack-clash-protection`, zero-initialised locals, `-fcf-protection=full` on x86-64 (CET landing pads, checked by counting `endbr64`) |

The baseline in every mode: PIE, full RELRO (`-z relro -z now`), non-executable stack, `-fstack-protector-strong` and `_FORTIFY_SOURCE=2` on the C runtime.

`--lto` adds `-flto` to the compile and link steps, and it applies to an Android build: the `.so` is all of the app's code, so that is where it saves the most (a hello-world APK measured 1,448,914 bytes without it and 744,426 with, and its x86_64 library 628,064 to 267,640; the same library still runs and its JNI entry points are unchanged). It is refused with `--mode=debug`, and on the Windows and macOS targets. With `--lto` the `program.o` written next to the binary is LLVM bitcode, not a linkable object; use `program` and `program.ll`.

Limits, stated plainly:
- The generated Ruu functions get no stack canaries. The protections above apply to the C runtime and to what the C compiler adds; adding `sspstrong` to the generated IR is a lowering change.
- `-fcf-protection` leaves no `.note.gnu.property` in the final file (the linker drops it because `program.o` is built from IR), so the kernel will not enforce CET for the process. The landing pads are present in the code.
- On the Android `.so` only the optimization level, `-g`, symbol stripping and `--lto` of a mode apply; on the Windows `.exe`, the optimization level, `-g` and stripping. The js backend ignores `--mode` and `--lto` and says so. The wasm backend takes `--mode=debug` (keep the debug sections and the name section) against every other mode (strip them), still applies none of a mode's other flags, and says so for `--lto` and for modes other than `debug` and `release`. The `audit` gate still runs for both.
- Hardening makes exploitation harder. It does not stop someone reverse engineering a binary: a stripped native Ruu program can still be disassembled, and its strings are readable.

### What `__wasi__` excludes, and what that cost

The runtime C is one translation unit for every target, so the parts wasi cannot have are compiled
out behind `#if !defined(__wasi__)`. There are twenty-one such sites, and the table below has one row for each: eleven platform
differences, seven defences, and three that together made one hole, now fixed. The verdict for each
is here so the next person does not re-litigate them one at a time, and the counts are written out
so a reader's arithmetic closes without having to ask. **difference** is a legitimate platform
difference with a sentence saying why; **defence** is code excluded because the generator already
refuses that namespace on wasm, before the C is reached.

| Site | What it guards | Verdict |
|---|---|---|
| `net_close_all` declaration | the socket cleanup routine | defence: `net::` is refused at build time on wasm |
| `errno.h`/`signal.h`/`unistd.h` | the POSIX process surface | difference: wasi-libc has none of it, and nothing below needs what it drops |
| `getentropy` declaration | the entropy source | difference: wasi has `getentropy`; `crypto::` is not weaker there |
| `getentropy` call | crypto entropy | difference: same site, the use |
| `SIGPIPE` ignored | the broken-pipe signal | difference: wasm has no signals, so there is nothing to ignore |
| `os::sleep` | blocking for a while | difference: a module cannot block the host's clock, so it returns at once |
| `os::platform` | the platform's name | difference: it answers `wasm`, which is the point of the function |
| `os::cwd` | the working directory | difference: a module has no filesystem of its own, so it answers `Err(os::no_cwd)` |
| `/sys` cpu parser | `os::cpu_count` on Linux | difference: it answers 1, because a module without shared memory runs on one core |
| `os::cpu_count` | the processor count | difference: same rule, the answer |
| `process::` | starting a child | defence: refused at build time, wasm has no processes |
| `ffi::` | dynamic loading | defence: refused at build time, wasm has no `dlopen` |
| `net::` | sockets and TLS | defence: refused at build time, wasm has no sockets |
| `sqlite3.h` include | the SQLite engine | defence: `sql::` is refused at build time |
| sqlite/net cleanup calls | closing handles at exit | defence: nothing to close |
| sqlite statement cleanup | finalizing statements | defence: same |
| `RUU_CWD` read, root | the sandbox root | difference: `node:wasi` has no working directory, so the loader passes one |
| `RUU_CWD` read, second path | the root again, for a relative path | difference: same |
| `fs_real` (POSIX realpath) | the link-aware resolver | **hole, fixed**: wasi has no realpath, so the resolver was not compiled at all |
| `fs_real_inside` | the check that the resolved path stays in the root | **hole, fixed**: this is the guard that was absent |
| the `fs_real_inside` call in `fs_abs` | the call that applied the check | **hole, fixed**: the call skipped the check on wasm |

What the table encodes: a **defence** row is safe only because the generator refuses that namespace
at build time, before the C is reached. The `#if` is a second line of defence standing where a
first one should be; the refusal is the first. `tests/wasm_refusals.test.js` holds the two
together by asserting each refusal's own message (its `E-BACKEND` code, the name it names and the
reason it gives, never "the build failed"), so the day a refusal stops being emitted, the guard
does not quietly become the only barrier.

**The one hole, and the fix.** `fs_real_inside` and its one call site were compiled out under
`__wasi__`, because `fs_real` is POSIX `realpath` and wasi has none. On wasm the sandbox root
check was therefore textual only, and a symlink inside the root that pointed outside it was
followed: `fs::read_text` read a file the sandbox said it could not reach, while the interpreter,
the js backend and the native builds answered `fs::outside_root`. The fix is not a workaround for
a missing guard, it is the resolver wasi never had: a component walk that `readlink`s each
component, bounded at 40 hops (the number POSIX allows a symlink chain before it gives up with
`ELOOP`), refusing with `fs::io` at the cap so a cyclic link is a refusal and not a hang. A cyclic
link reads as `fs::io` on every backend, the native ones included. The cost is stated where it is
paid: a wasm build walks the components of every path; the interpreter, the js backend and the
native builds ask `realpath` and do not. Severity caveat, kept because it is true: with a single
preopened directory the host refuses the read anyway, but under the loader this tree generates for
`node:wasi` the read went through, so the module cannot leave this to the host.
