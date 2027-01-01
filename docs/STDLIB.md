# Ruu standard library

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

Both parts are wired into the compiler and callable from Ruu source:

1. **`crypto::*` and `Vec<T>`** are natives, implemented in `std/crypto.js` and `std/vec.js`
   and reached from the interpreter through its native table.
2. **Twenty-five modules in `std/`** (core, collections, math, float, string, io, os, process, ffi,
   filesystem, network, reflect, time, json, binary, testing, path, rand, wasm, image, text, sqlite, zip,
   sdl, regex) are JavaScript modules registered through one interface; `MODULES` in `std/registry.js` is
   the list, and it is the count to trust. The checker
   takes their signatures from `std/signatures.js`, the interpreter takes their
   implementations from `std/registry.js`, and the types they name (`Result`, `StdError`,
   `JsonValue`, `Map`, `StrMap`, `StrSet`) come from `std/prelude.js`. Nothing has to be imported:
   `string::trim` and `math::abs_int` are names like any other.

"Wiring" at the end of this file says where each of those pieces is picked up.

## Result values

Everything that can fail returns a `Result` instead of throwing:

    enum Result<T> { Ok(T), Err(StdError) }
    struct StdError { code: string, message: string }

so Ruu code can match on it:

    match string::parse_int(text) {
      Result::Ok(n) => print("parsed " + to_string(n)),
      Result::Err(e) => print(e.code + ": " + e.message),
    }

The arms may also be written `Ok(n)` and `Err(e)`: when the matched value is a `Result` from
a library call, the checker infers the enum and does not need the qualifier. Both spellings
work, including inside a `match` on the call itself:

    match math::decimal_parse("12.50") {
      Ok(n) => { print(to_string(n)); }
      Err(e) => { print(e.code); }
    }

A `let` binding does not need an annotation either: `let r = math::abs_int(-4);` is a
`Result<int64>`, and `?` propagates its error the same way it propagates a `none`.

Codes are stable strings, one per failure kind: `std::bad_arg`, `std::out_of_range`,
`std::overflow`, `std::div_zero`, `std::bad_scale`, `std::bad_rounding_mode`,
`fs::not_found`, `fs::permission`, `fs::outside_root`, `fs::not_utf8`, `json::bad_value`, `time::bad_format`,
`binary::bad_base64`, `test::failed`, and so on. The full list is the `BadArg` codes in the
modules; each module's header lists its own.

A function whose signature returns `T` rather than `Result<T>` is total for well-typed
arguments (`string::trim`, `collections::sort_int`, `fs::exists`, ...). Those still return
`Err('std::bad_arg')` if a value of the wrong runtime type reaches them, which can only
happen when the checker is bypassed; that is a safety net, not part of the type.

The three filesystem predicates (`exists`, `is_file`, `is_dir`) are total in a second sense:
a path they cannot use at all (empty, containing a NUL byte, or outside the registry's root)
is answered `false`, because a `bool` position cannot carry an error. The functions that
open the path (`read_text`, `write_text`, `list_dir`, ...) report the reason.

## `crypto::` (callable from Ruu today)

Types: `bytes` (immutable byte string), `secret` (opaque; cannot be printed, converted,
compared with `==`, or cast).

| Function | Signature |
|---|---|
| utf8 / from_hex / to_hex | string -> bytes / string -> bytes / bytes -> string |
| sha256, sha512, sha3_256, blake2b | bytes -> bytes |
| hmac_sha256 | (secret, bytes) -> bytes |
| hkdf_sha256 | (ikm: secret, salt: bytes, info: bytes, len: uint32) -> secret |
| argon2id | (password: secret, salt: bytes, t, m, p, len: uint32) -> secret |
| random_bytes / random_secret | uint32 -> bytes / secret (OS CSPRNG) |
| prove | (key: secret, context: string, payload: bytes) -> proof (Ed25519 over the seal.js canonical message; empty context traps) |
| verify_proof | (public: bytes, context: string, proof) -> ?verified (`none` on any mismatch) |
| verified_payload | verified -> bytes |
| proof_to_bytes / proof_from_bytes | proof -> bytes / bytes -> ?proof (layout check only) |
| secure_id / secure_id_parse | () -> secure_id (16 CSPRNG bytes, shown as 32 hex characters) / string -> ?secure_id (`none` unless 32 lowercase hex) |
| secret_from_bytes / secret_copy | bytes -> secret / secret -> secret (explicit copies) |
| secret_eq | (secret, secret) -> bool, constant-time compare of the bytes |
| secret_len | secret -> uint64 |
| reveal | secret -> bytes, only inside `unsafe` |
| aead_seal / aead_open | ChaCha20-Poly1305; open returns `?bytes`, `none` on authentication failure |
| aes_gcm_seal / aes_gcm_open | AES-256-GCM, same shape |
| ed25519_generate / _public / _sign / _verify | seed as secret; verify returns bool |

Wrong key or nonce sizes trap with `[crypto]`. The caller owns nonce uniqueness. Sizes are
checked too: `random_bytes` and `random_secret` take 0..65536 bytes, `hkdf_sha256` at most
255 hash outputs (8160 bytes), `argon2id` at most 2^20 KiB of memory and a 1024-byte tag.
`docs/CRYPTO.md` states the limits of these implementations.

## `Vec<T>` (callable from Ruu today)

| Operation | Notes |
|---|---|
| `Vec::new()` | element type from context (`let v: Vec<int32> = Vec::new();`), else E0231 |
| `Vec::from([a, b, c])` | element type inferred from the array |
| `v.push(x)`, `v.pop() -> ?T` | `pop` on an empty vector gives `none` |
| `v.len()` / `len(v)`, `v.is_empty()` | length is `uint64` |
| `v.get(i) -> ?T` | out of range gives `none` |
| `v[i]`, `v[i] = x`, `v.set(i, x)` | out of range traps with `[bounds]`; index must be unsigned |
| `v.insert(i, x)`, `v.remove(i) -> T` | `insert` shifts the tail right (`i == len` appends), `remove` returns the element and shifts the tail left; `insert` past the end and `remove` out of range trap with `[bounds]`. Both are O(n) |
| `v.clear()` | |
| `for x in v`, `for x in &v` | iterates over a snapshot of the elements |
| `==`, `to_string` | structural; a `Vec` holding secrets cannot be printed or compared |

Vectors are values: `let b = a;` and passing by value copy every element. Mutations made
inside an `atomic` block are rolled back if it traps. Not built in as methods: insert, remove,
extend, slicing, sorting. `collections::` is wired in and callable from Ruu today: it covers
sorting, slicing, concatenation, reversal, de-duplication, search, the integer summaries, and
`collections::map(&v, f)` / `collections::filter(&v, f)`, which take a closure or a function
value (`filter` needs `f` to return `bool`).

```ruu
fn main() {
  let v: Vec<int64> = Vec::from([3, 1, 2, 1]);
  print(to_string(collections::len(&v)));
  print(to_string(collections::sort_int(core::clone(&v))));
  match collections::slice(&v, 1, 3) {
    Ok(s) => { print(to_string(s)); }
    Err(e) => { print(e.code); }
  }
  print(to_string(v));
}
```

```text
4
[1, 1, 2, 3]
[1, 2]
[3, 1, 2, 1]
```

The last line is the point of the `&Vec<T>` rule below: `len` and `slice` borrowed `v` and
`sort_int` worked on a clone, so `v` is unchanged.

## The `std/` modules

Each is a file with `export function register(reg)` and one `reg.define(name, arity, fn)` per
function. 411 functions in total across 24 modules (binary 21, collections 51, core 15, ffi 5, float 21, fs 24,
img 10, io 7, json 23, math 41, mz 16, net 17, os 9, path 9, process 2, rand 6, reflect 3, rx 7, sdl 7,
sql 24, string 46, testing 11, text 23, time 13), plus the wasm-rendering surface in `wasm.js`, 32 `crypto::` natives and 11 `Vec<T>` natives. The 24 `sql::` functions are the low-level engine under the `sqlite` module (`compiler/stdruu/sqlite.ruu`); on the interpreter and the js backend they answer `Err(sql::unsupported_backend)`.

### core

| Function | Signature |
|---|---|
| type_name | any -> string (`int`, `float`, `decimal`, `money`, `vec`, `struct:P`, ...) |
| clone | any -> any (deep copy; bytes immutable, secrets never copied) |
| equal | (any, any) -> bool (structural; secrets are never equal) |
| to_int / to_float / to_bool | any -> Result<int64> / Result<float64> / Result<bool> |
| ok / err | any -> Result / (string, string) -> Result |
| is_ok / is_err | Result -> bool |
| unwrap_or | (Result, T) -> T |
| error_code / error_message | Result -> string (empty on Ok) |
| is_none / or_else | ?T -> bool / (?T, T) -> T |

### collections

Vec helpers (never mutate their argument): `len`, `is_empty`, `get`, `slice`, `concat`,
`reverse`, `contains_int`, `contains_string`, `index_of_int`, `index_of_string`, `sort_int`,
`sort_string`, `sort_decimal`, `unique_int`, `unique_string`, `sum_int`, `min_int`, `max_int`,
`count_int`, plus `map` and `filter`, which take a closure or function value.

These read-only functions take `&Vec<T>`, and a place is borrowed for you:
`collections::len(v)` and `collections::len(&v)` are the same call, and `v` is still usable
afterwards. The functions that build a new value (`sort_int`, `reverse`, `concat`,
`unique_int`, ...) take the vector by value, because they return a new one; passing a borrowed
place to those is an error, which is the point: a sort you did not ask to keep cannot silently
replace your vector.

`unique_int` and `unique_string` sort before they de-duplicate, so their result is in
ascending order and adjacent equal elements are the ones removed.

Two ordered collections, both persistent (every update returns a new value):

- `Map`: string keys, `int64` values, a persistent AVL tree: lookup, insert and remove are O(log n) and updates share untouched branches.
  `map_new`, `map_len`, `map_set`, `map_get`, `map_has`, `map_remove`, `map_keys`,
  `map_values`, `map_pairs`, `map_merge`.
- `StrMap`: string keys, `string` values, kept sorted by key in flat vectors, binary-search lookup. `smap_new`, `smap_len`,
  `smap_set`, `smap_get` (`?string`), `smap_has`, `smap_remove`, `smap_keys`, `smap_values`,
  `smap_pairs`, `smap_merge`. The readers take `&StrMap`.
- `StrSet`: sorted, unique strings. `set_new`, `set_len`, `set_add`, `set_has`, `set_remove`,
  `set_items`, `set_union`, `set_intersect`, `set_difference`, `set_is_subset`.

`StrMap` and `StrSet` are sorted flat vectors, not hash tables: lookup is O(log n), insertion is O(n).
That is a deliberate trade for predictability. `Map` is the tree and does not have that cost. A
`StrMap`, `StrSet` or `Map` cannot be built with a struct literal (E0801); use the `*_new` functions.

### math

`abs_int`, `abs_float`, `abs_decimal`, `sign_int`, `sign_decimal`, `min_int`, `max_int`,
`min_float`, `max_float`, `min_decimal`, `max_decimal`, `clamp_int`, `pow_int`, `pow_float`,
`sqrt_float`, `is_even`, `is_odd`, `gcd`, `lcm`, `div_floor`, `div_ceil`, `div_trunc`,
`div_euclid`, `rem_trunc`, `rem_euclid`, `div_rem`, `round_dec`, `trunc_dec`,
`rounding_modes`, `decimal_parse`, `decimal_format`, `decimal_scale`, `decimal_compare`,
`decimal_is_zero`, `decimal_is_negative`, `decimal_rescale`, `decimal_add`, `decimal_sub`,
`decimal_mul`, `decimal_div`, `decimal_abs_diff`.

`abs_float` (non-finite argument), `sqrt_float` (negative or non-finite), `pow_float` (a
non-finite result) and `string::repeat` (over 1 Mi code points) are declared to return a
plain float64 or string. The std layer reports bad input as an `Err` Result, which cannot
be used as either, so a program that calls them with bad input stops with a located
`[std]` runtime error naming the function and its `std::` code. Check the argument first.
The time natives that return a plain value behave the same way: `format_iso`, `format_date`,
`format_time`, `format_month_name`, `weekday`, `diff_millis`, `days_between` and `is_leap_year`
stop with a located `[std]` error carrying `time::out_of_range` when an instant is outside
`0000-01-01T00:00:00.000Z` to `9999-12-31T23:59:59.999Z`. `add_millis`, `days_in_month` and
`parse_iso` return a `Result`, so they report the same code as an `Err` you can match.

The rule is general: a std function whose signature returns a plain type (not a `Result`) stops
the program with a located `[std]` error when it is given input it cannot handle, and one that
returns a `Result` reports the failure as an `Err`. Besides the ones above, the plain-returning
functions that can fail are `math::decimal_mul` (a product scale over 38, `std::bad_scale`),
`string::format_int` (a width too large to build), `json::float` (a non-finite float),
`json::obj` (keys and values of different lengths, or a duplicate key), `json::get` and
`json::decimal` (a non-decimal argument), `json::at` (a value of the wrong kind, or an index too large; a missing key or an index past the
end is still `none`), and `binary::repeat` and `binary::zero` (a result too large).

Rounding modes, the same seven the language's `div_round` accepts: `down` (toward zero),
`up` (away from zero), `floor`, `ceil`, `half_up`, `half_down`, `half_even`. Division always
takes an explicit scale and mode; `decimal_div(a, b, scale, mode)` returns `Result` and
rejects a scale above 38. `gcd` and `lcm` take `int64 min` as an argument without failing on
its magnitude, and report `std::overflow` only when the result itself has no `int64` spelling.

### string

Indices count code points, ranges are half-open `[start, end)`, and an out-of-range index is
an `Err`, never a silent clamp. `char_len` counts code points; `byte_len` counts UTF-8 bytes.
Case mapping is the Unicode default mapping (table-driven on every backend, verified identical on
all four by `tests/stdruu/case_sweep.ruu`), so `ß` becomes `SS` and the length can change. Grapheme clusters (an emoji with a skin tone, a letter plus a combining
mark) still count as several code points.

`hash(text, seed)` is FNV-1a over the text's UTF-8 bytes: start from `seed`, and for each byte
`h = (h ^ byte) * 1099511628211`, wrapping to 64 bits, returned as the language's one 64-bit integer.
It is for table keys and cheap comparison and it is not a cryptographic hash - `crypto::sha256` is
that. Hashing bytes rather than code points is deliberate: two texts that share code points and
differ in encoding must not share a key. The accumulator wraps on purpose, so the value is a bit
pattern, and a negative result is not an error.

`split`, `split_whitespace`, `join`, `trim`, `trim_matches`, `trim_start`, `trim_end`, `insert`, `remove`, `replace`,
`replace_all`, `find`, `rfind`,
`contains`, `starts_with`, `ends_with`, `count`, `hash`, `to_upper`, `to_lower`, `repeat`, `slice`,
`char_len`, `byte_len`, `chars`, `reverse`, `is_empty`, `pad_left`, `pad_right`, `parse_int`,
`parse_float`, `format_int`, `compare`, `lines`, `is_alphabetic`, `is_digit`, `is_alphanumeric`,
`is_whitespace`, `is_uppercase`, `is_lowercase`, `is_punctuation`. The last seven are Unicode
property tests (`/^[\\p{Alphabetic}]+$/u` and so on): true when the string is not empty and every
code point has the property.

`split_whitespace` splits on runs of the same characters `trim` removes (Unicode `White_Space`
plus U+FEFF) and produces no empty pieces, so leading or trailing whitespace adds nothing and
`split_whitespace("   ")` is `[]`. `trim_matches(text, characters)` removes the code points listed
in `characters` from both ends only, and trims nothing when that set is empty:
`trim_matches("xaxbx", "x")` is `"axb"`.

`insert(text, at, extra)` and `remove(text, at, count)` are the only two that edit a string, and
both are code-point indexed and return `Result<string>`: an index past the end, or a count that runs
past it, is an `Err(std::out_of_range)`, never a clamp. `insert("abc", 3, "x")` is `"abcx"` and
`remove("abcdef", 1, 3)` is `"aef"`; a zero count is allowed and changes nothing.

Edge cases, the same on every backend: `lines` splits on `\n` and `\r\n` (the `\r` of a CRLF is
not part of the line; a lone `\r` stays), and a final line break does not add an empty line, so
`lines("a\r\nb\r\n")` is `["a", "b"]` and `lines("")` is `[]`. `split(text, sep)` keeps every
empty piece: `split("", ",")` is `[""]` (one empty piece, like Python, JavaScript and Rust),
`split("a,,b,", ",")` is `["a", "", "b", ""]`, and an empty `sep` splits into characters, so
`split("", "")` is `[]`. `parse_float("-0")` is negative zero, which keeps its sign (`1.0 / x` is
`-Infinity`) but prints as `0.0` like every other float zero.

Input checks, for text that came from outside: `is_ascii(s)` (every byte below 0x80; true for
the empty string), `is_valid_identifier(s)` (an ASCII letter or `_`, then ASCII letters, digits or
`_`; not empty), `is_numeric_text(s)` (an optional `+` or `-`, then one or more ASCII digits; no range
check, so `"99999999999999999999"` is true, and `parse_int` is what finds it too large),
`has_control_chars(s)` (any code point below 0x20 other than tab, line feed and carriage return, or
0x7f; a string holding a NUL only exists in the interpreter and js, and has it) and `max_len_ok(s, n)`
(at most `n` code points; a negative `n` is `std::bad_arg`, a trap in this plain slot). All five are
exact on every backend and read no locale or Unicode table. They check text; they do not clean it,
and a `true` is not a proof that the text is safe for any particular use.

The pattern and the replacement are both plain text, not patterns: `replace` and
`replace_all` write the replacement literally (`$&` and `$$` mean themselves in both), and
`count` counts non-overlapping matches. `replace` and `replace_all` need a non-empty pattern,
and `pad_left` and `pad_right` need a fill of exactly one code point. They return a plain string, so
a bad pattern or fill stops the program with a located `[std]` error carrying `std::bad_arg`.

### io

`print`, `print_line`, `eprint`, `eprint_line`, `read_line`, `read_all`, `flush`. The registry
owns the streams (`createRegistry({ out, err, readStdin })`), which is how the tests run them
without touching the process. `read_line` returns `Err('io::eof')` at end of input; `read_all`
returns `Ok("")`.

`flush` pushes whatever is buffered out to the operating system and never traps. The interpreter
and the js backend hand every write to the host as it happens, so there is nothing buffered there
and it returns at once; the native build flushes stdout and stderr, which is what makes a line
written before a wait reach a pipe before the program exits. It exists so that a program written
against a buffered stream keeps working when it is ported.

### os

`args`, `env`, `exit`, `sleep`, `platform`. The registry owns the values
(`createRegistry({ args, env })`; the defaults are the command line after the program and
`process.env`). `exit` throws `ProgramExit` from `std/os.js`, which is deliberately not caught by
the std layer, so the code reaches whoever started the program. See REFERENCE.md section 15.

`sleep(millis)` blocks for that long. A zero or negative count returns at once instead of
trapping, so a computed delay is safe. The interpreter and the js backend use the host's
synchronous wait (`Atomics.wait`, spinning on the clock where the host refuses it), the native
builds call `nanosleep`, and a wasm build returns at once: the clock there belongs to the host
and a module cannot block it. That last one is a stated difference, not an accident, so a wasm
program that must wait has to be driven by its host.

`platform()` gives one name for the host the program runs on: `linux`, `macos`, `windows`,
`android`, `wasm` or `browser`. It is the library's own spelling (`macos`, not `darwin`;
`windows`, not `win32`), so a program branches on one name on every backend.

### process

`run`, `spawn`. Both take a `Vec<string>` whose first element is the program to run and give
back `Result<int64>`: `run` waits for the child and returns its exit code, `spawn` returns the
child's pid and does not wait (if the program exits first the child keeps running on its own,
like a shell's `&`). `argv[0]` is looked up on `PATH` when it has no slash, so `"sh"` finds
`/bin/sh`; the rest are the child's arguments. The child inherits this program's stdin, stdout
and stderr, so its output arrives in the same stream and in order, and there is no pipe to
drain.

A normal exit gives 0 to 255. A child killed by a signal gives 128 plus the signal number, the
shell's convention (`SIGTERM` gives 143), and all three backends report the same number. A
program that cannot be started is an `Err`, never a trap: `process::not_found` for a name that
does not resolve, `process::denied` for one the system will not execute, `process::failed`
otherwise, and `std::bad_arg` for an empty `argv`.

Starting a child is a capability, `process.spawn`, because a child is a whole program running
with this process's own rights. Without it both calls answer `Err(process::denied)`; the native
binary traps with the same code. What the child may then do is the operating system's business,
not the language's.

Available on the interpreter, the js backend and the native llvm targets (Linux, macOS,
Windows; the Windows path uses `_spawnvp`/`_cwait` and is compile-verified only). Android
refuses `process::` at build time, because an app cannot start another program: the sandbox
denies exec. wasm refuses it at build time, because there are no processes there.

Deliberately missing: no pipes (so no way to read a child's output separately), no environment
or working-directory arguments, and no way to kill a child. Each needs a handle type and an
ownership story, and a half-built one would be worse than none.

### ffi

`open`, `sym`, `close`, `call_i64`, `call_f64`: the run-time half of the C ABI
(docs/C_ABI.md, "step 2"). `ffi::open(path)` loads a shared library and gives back a handle
(`Result<int64>`), `ffi::sym(handle, name)` resolves one symbol to an address
(`Result<int64>`), `ffi::close(handle)` unloads it, and `ffi::call_i64(address, args)` /
`ffi::call_f64(address, args)` call that address with up to six `int64` or `float64` arguments
(`Result<int64>` / `Result<float64>`).

Nothing can check a resolved symbol's real signature against the call, so the program is
responsible for calling it with the shape the C function really has; a wrong shape is undefined
behaviour, not an error this layer can catch. That is why the whole namespace is the `ffi`
capability, the same one `extern "C"` needs, and why it exists only where `dlopen` does. Every
`ffi::` call must also be inside an `unsafe { }` block (E0310), exactly like an `extern "C"`
call: foreign code can corrupt memory or abort the program.

Errors: `ffi::open_failed` (the loader refused the path), `ffi::no_symbol` (the library does not
export that name), `ffi::close_failed`, `ffi::bad_handle` (handle 0), `ffi::null_symbol`
(address 0), `ffi::too_many_args` (more than six arguments). `ffi::close(0)` is `Ok(())`.

The native llvm targets implement it: Linux and macOS through `dlopen`/`dlsym`/`dlclose`,
Windows through `LoadLibraryA`/`GetProcAddress`/`FreeLibrary` (compile-verified only), Android
through bionic's `dlopen` (build-verified only; not run on a device here). The interpreter and
the js backend answer `Err(ffi::unsupported_backend)`, and wasm refuses it at build time.

### filesystem

`read_text`, `read_bytes`, `read_range`, `write_text`, `write_bytes`, `append_text`, `exists`, `is_file`,
`is_dir`, `size`, `list_dir`, `create_dir`, `create_dir_all`, `remove_file`, `remove_dir`,
`rename`, `join`, `basename`, `dirname`.

Errors are mapped to stable codes: `fs::not_found`, `fs::exists`, `fs::not_a_dir`,
`fs::is_dir`, `fs::permission`, `fs::io`, `fs::bad_path`. With `createRegistry({ fsRoot })`
every path is resolved inside that root and `..` cannot climb out (`fs::outside_root`);
without a root, paths behave like any other program's.

Under the CLI, `ruu run` and `ruu test` set that root to the working directory you invoke them
from, not the directory the program lives in: `ruu run ~/Downloads/thing/main.ruu` from your home
gives `fs::` your home directory. That is deliberate - it is what a built artifact does, and it
makes a program behave the same from source and from a shipped binary - but it means the way to
bound a program you did not write is to invoke it from a small directory. `fs::` is one
capability, not a sandbox: `os::`, `net::` and the rest are gated separately. A built artifact is
relocatable and confines `fs::` to the working directory it is started in, unless
`--fs-root=<dir>` bakes another root in at build time (`RUU_FS_ROOT` overrides it at
runtime). All three modes accept `--fs-root=<dir>`, which
replaces the root, and `--fs-open`, which lifts the confinement so relative paths resolve
against the working directory. A path that leaves the root is `fs::outside_root`, and
`exists`/`is_file`/`is_dir` answer `false` for it.

`fs::read_text` is strict about encoding: a file that is not valid UTF-8 comes back as
`fs::not_utf8` rather than as text with replacement characters in it, because a silently
altered string is the one thing a language that promises exact values must not return. Use
`fs::read_bytes` when you want the bytes whatever they are. A file that holds a NUL byte is
`std::nul_in_string` rather than `fs::not_utf8`: a NUL is valid UTF-8, and it is the string rule
rather than the encoding that refuses it (SPEC S2.7). A program built with the js
backend carries the same rule, and carries its root with it: the artifact writes to the
directory the source file was in, not to wherever it happens to be run from.

`fs::read_range(path, offset, len)` reads a window instead of the whole file: at most `len` bytes
starting at `offset`. A window that runs past the end returns the bytes that are there, never an
error, because the caller walking a table reads its last record with a full-size window; an offset
at or past the end returns empty. A negative offset or length is `std::bad_arg`, and so is a length
above 67108864 bytes: a read is bounded so a wrong size cannot ask for an unbounded allocation.
Every backend reads the same windows and agrees byte for byte (`tests/fs_read_range.test.js`).

A registry root may be written with or without a trailing separator. `exists`, `is_file` and
`is_dir` answer `false` for a path they cannot use; `join`, `basename` and `dirname` are text
operations with no filesystem access, so they are total.

### network

`net::http_get(url: string) -> Result<string>` and `net::http_post(url: string, body: string) ->
Result<string>` are a small HTTP client. `net::http_get_ms(url, ms)`, `net::http_post_ms(url, body,
ms)` and `net::https_get_ms(url, ms)` are the same calls with their own wait, a whole number of
milliseconds from 1 to 600000; the plain three wait 10 seconds, which is the documented default and
the value they pass on. The wait is set on the socket for that request (`SO_RCVTIMEO` and
`SO_SNDTIMEO`, with a non-blocking connect under a poll on the same deadline), so it covers the
connect, the send and the reply together, and a server that trickles bytes cannot hold a call open
past it. A call that runs out of its wait fails with `std::timeout`, and the message says how long
it waited, in milliseconds. There is no server, no redirect following and no
header access. A program can reach no host unless the run names it: `--net-allow=host[,host]` on
`ruu run`, `ruu test` and `ruu build` (the list is baked into a built program, like `--fs-root`).
The default is deny: a call to any other host returns `Err` with code `net::denied` and opens no
socket. A host matches by its exact lower-case name, with no wildcard and no subdomains, and only
flags before a bare `--` count, so the program's own arguments cannot grant access.

`http://host[:port]/path` and `https://host[:port]/path` are spoken. `https` runs TLS with a
vendored BearSSL client: the certificate chain is validated against trust anchors and the name in
the certificate must match the url's host. Anchors come from the directory named by the
`RUU_TLS_CA_DIR` environment variable (PEM files), else, on Android, `/system/etc/security/cacerts`,
else `/etc/ssl/certs`. With no anchors at all the call fails with `net::tls`. The default port is
443 for `https` and 80 for `http`, and a request is never downgraded from https to http. TLS is
compiled in on the native `llvm` host target only (it is linked by the program's TLS calls, not
by `--net-allow` alone), and on a cross target only once that target's BearSSL archive is built; on
the interpreter, `js` and `wasm`, `https://` is refused with `net::unsupported_scheme`. The request
is HTTP/1.0 with `Connection: close`, a `Host` header, `User-Agent: ruu`, and for a post a
`Content-Type: text/plain; charset=utf-8` and `Content-Length`. The reply body is whatever follows
the header until the server closes. A fragment in the url is dropped, a path may hold only visible
ASCII, and the host is a name or an IPv4 address (no IPv6 literal). A 2xx reply gives the body as
`Ok(string)`; a body that is not valid UTF-8 is `net::not_utf8`, and a body that holds a NUL byte is
`std::nul_in_string`, because a NUL is valid UTF-8 and it is the string rule, not the encoding, that
refuses it (SPEC S2.7). Each limit
is the wait above (10 seconds by default) for the whole call, and 16 MiB of reply. Error codes:
`net::bad_url`, `net::unsupported_scheme`, `net::denied`, `net::connect`, `std::timeout` (with the
wait in the message), `net::protocol`,
`net::status` (any non-2xx, message `HTTP <code>`, the body is not returned), `net::not_utf8`,
`std::nul_in_string` (a NUL in the body), `net::too_large` and, for https, `net::tls` (no trust anchors, a rejected certificate, a name
mismatch, or a peer that is not speaking TLS).

The interpreter and `js` (on Node) run the socket work in a short-lived child process of the same
Node, so the call blocks like any other. The native `llvm` backend on Linux and macOS uses POSIX
sockets and gives the same bytes, codes and messages. The Windows and Android `llvm` targets have
sockets too (see Android below). `wasm` and the browser build have none and refuse by name. On the
interpreter and `js` through Node's TLS client. On the native `llvm` targets (host, Windows,
Android) `https` is encrypted and authenticated by BearSSL as described above; on the interpreter
and `js` by Node, with the same anchors rule and the same `net::tls` on a refusal.

Android: `net::` with TLS links one BearSSL archive per ABI - `libbearssl-android-arm64.a` for
arm64-v8a and `libbearssl-android-x86_64.a` for x86_64 - and both are local build artifacts, not
committed. `sh compiler/backend/vendor/bearssl/build.sh` with no arguments builds them from the
vendored sources. Until a tree has them, a program that calls `http_get`, `http_post`, `https_get`
or `ws_connect` stops at build time with `error[E-BACKEND]` and `net:: with TLS (--net-allow) is not
available for --target=aarch64-linux-android: no prebuilt BearSSL archive for this target exists
yet (build it with compiler/backend/vendor/bearssl/build.sh). ...`, which names no other target
because none has the archive; `docs/ANDROID_PLATFORM.md` has the message in full. An APK needs
`--net-allow=<host>` plus `--permission=android.permission.INTERNET` (the build refuses the first
without the second). `net::` is also the way to reach a cleartext `http://` host, which
`android::http_get` cannot (Android policy refuses cleartext through the platform client).
Verification level: both archives link, and each ABI's built `libprogram.so` carries the P-256 group
order and the ecdsa-with-SHA256 and sha256WithRSA OIDs with no BearSSL symbol left undefined, which
`tests/android_tls.test.js` reads out of the APK; the same app without TLS carries none of it. No
handshake has been made from a phone by these tools. Device-confirmed by the project owner on a
realme RMX5070 running Android 16 (API 36), where an http and an https request each returned a
577-byte reply; the record of that run does not say which module made the request, so it is not
evidence that `net::` works in an Android build. Not emulator-verified in this tree.

The native `llvm` backend also has interactive sockets, on Linux, macOS and Android (the Android
build links; interactive sockets, `tcp_*` and `ws_*`, have no device result yet):

- `net::dns_resolve(host: string) -> Result<string>`: the first IPv4 address as `Ok("a.b.c.d")`.
- `net::tcp_connect(host: string, port: int64) -> Result<int64>`: a connected socket as an int64
  handle. `net::tcp_send(fd, bytes) -> Result<int64>` sends, `net::tcp_recv(fd, max: int64) ->
  Result<bytes>` reads up to `max` bytes, `net::tcp_close(fd) -> int64` closes. A clean close by
  the peer reads as `Ok("")`.
- `net::ws_connect(url: string) -> Result<int64>`: a WebSocket client handshake over a `ws://` or
  `wss://` url. `wss` runs the same handshake and framing through the TLS client described above,
  with the same anchors and the same `--net-allow` host check, default port 443; a failed
  handshake is `net::tls` and is never downgraded to `ws`. TLS here is compiled in on the native
  `llvm` host target only, and on a cross target only once its BearSSL archive is built.
  `net::ws_send_text(fd,
  string)` and `net::ws_send(fd, bytes)` send one frame, `net::ws_recv(fd) -> Result<bytes>` and
  `net::ws_recv_text(fd) -> Result<string>` read the next data frame. Ping frames are answered
  internally; a peer close frame ends reads with `net::closed`. `net::ws_close(fd) -> int64`
  sends a close frame and closes.

The same `--net-allow` rule covers them: the host must be named or the call is `net::denied` and
opens no socket. Sockets are plain text, never encrypted. New codes: `net::dns` (no answer or no
IPv4 address), `net::io` (a send or recv that failed mid-stream), `net::closed` (the peer closed
a WebSocket), `net::protocol` (a bad WebSocket handshake or frame). Every call has a 10 second
deadline (`std::timeout`). Handles are closed automatically at process exit, like the `sql::`
ones. The interpreter and the `js` backend have no interactive sockets: there these functions
return `Err` with code `net::unsupported_backend`, and `wasm` refuses the build by name.

### wasm

The 18 `wasm::` functions (`fb_*`, `state_*`, `arr_*`) are the native-rendering surface: a framebuffer, state
slots and int64 arrays for programs built with the wasm or html target. They are listed in docs/WASM.md.

### reflect

`reflect::variant_name(e) -> string` gives the name of the variant an enum value holds:
`Color::Blue(3)` is `"Blue"`, `Color::Red` is `"Red"`, a `Result` is `"Ok"` or `"Err"`. That is all
of the variant half.

`reflect::field_types(s) -> Vec<string>` gives the static type of each field, in the same order, as
the compiler decided it: `?string`, `Vec<string>`, `[int64; 3]`. It answers on the interpreter and
`js` as well as the compiled backends, and it is what `agent_tool` builds a JSON schema from, so a
tool's description and its handler cannot disagree.

`reflect::field_names(s) -> Vec<string>` gives a struct value's field names in declaration order,
whatever order the literal wrote them in (`P { m: true, z: 1 }` still gives `z`, `m`). A generic
struct instance gives its own declared names. The argument must be a struct value; the interpreter and
`js` take anything else as `std::bad_arg`, and `llvm` and `wasm` refuse it at build time from the
static type. There is no field read or write by a name chosen at run time, and no lookup of a type
by name: those are refused, not approximated. The interpreter and `js` take a non-enum argument as `std::bad_arg`;
`llvm` and `wasm` decide it from the static type and refuse the call at build time, so a program that
passes a non-enum value is rejected there rather than trapping. The argument must be an enum
value whose type is known at the call (not an optional or a reference).

### time

`now_millis`, `now_unix`, `format_iso`, `parse_iso`, `format_date`, `format_time`,
`format_month_name`, `weekday`, `diff_millis`, `add_millis`, `days_between`, `is_leap_year`,
`days_in_month`.

Instants are `int64` milliseconds since the Unix epoch. Everything is UTC and fixed-width;
there is no local-time zone handling, because a time zone needs a database that changes
several times a year and a wrong answer would be silent. The representable range is
`0000-01-01T00:00:00.000Z` to `9999-12-31T23:59:59.999Z`, which is exactly the range the
four-digit formats can write; anything outside it is `time::out_of_range` (an `Err` from the
functions that return a `Result`, a trap from the ones that return a plain value). `parse_iso`
accepts `YYYY-MM-DD` and `YYYY-MM-DDTHH:MM[:SS[.fff]]` (a space may stand in for the `T`),
with `Z`, a `±HH:MM` or `±HHMM` offset, or no zone (which means UTC), and validates the
calendar date (2023-02-29 is `time::bad_format`). A fraction finer than a millisecond is
refused rather than truncated.

## Bundled Ruu modules: `map`

`Map<K, V>` is generic over both halves - the feature the prelude's `Map` (string to int64) and
`StrMap` (string to string) each pinned. A map carries its own equality and hash, so any `K` works: the
four `hash_string`, `hash_int`, `hash_bool` and `hash_float` functions cover the builtin key types, and
a program with its own key type supplies both functions.

```ruu check
import map;

fn main() {
  var m: map::Map<string, int64> = map::new(|a: string, b: string| a == b, map::hash_string);
  map::put(&mut m, "one", 1);
  map::put(&mut m, "one", 11);
  print(to_string(map::len(&m)) + " " + to_string(map::get(&m, "one") ?? 0 - 1));
  print(to_string(map::capacity(&m)) + " " + to_string(map::consistent(&m)));
  match map::remove(&mut m, "one") { some(v) => { print(to_string(v)); }, none => { print("none"); } }
}
```

The value type is whatever the program says: a string, a struct, a `Vec<string>`, another map. The key
type is too, with the caller's own equality and hash - a struct key is two functions at `new` and nothing
else. For the two common key types there are constructors that spell the closure for you:
`map::new_string()` and `map::new_int()`, with the value type taken from the declaration -
`var m: map::Map<string, int64> = map::new_string();`.

`map::get_or(&m, k, fallback)` is the read a program wants when the absence has an obvious answer, and
`map::entries_of(&m)` answers a `Vec<map::Entry<K, V>>` - `key` and `val`, both public - so a loop over a
map reads a key with its value instead of keeping two vectors in step.

`map::Map` is a distinct type from the prelude's `Map`, so a program can use both in one file; the
generic one is an addition, not a replacement, and `collections::map_*` keeps working unchanged.

WHAT A PROGRAM CAN EXPECT, because a container's shape is a promise about cost: open addressing over a
table of entry indices, a load factor of 3/4, and double-and-rehash before an insert would pass it - so 8
slots up to 6 entries, 16 up to 12, 32 up to 24. `capacity` is public so a program (and the test that pins
this) can see the table rather than trust the sentence. Lookup is expected O(1). REMOVAL IS O(n): the
entry is swap-removed and the slot table rebuilt in place, so no tombstones accumulate and no third state
leaks; a tombstone path is the next stage if a program ever removes in bulk.

The slot table is rebuilt IN PLACE - grown by pushing and cleared where it stands - rather than by
building a fresh `Vec` and assigning it over the field. On native today a `Vec` assigned over a `Vec`
field strands the buffer it replaced, so the obvious version would cost the old table on every rehash.

`update(&mut m, k, if_absent, f)` is the counter idiom in one borrow - `map::update(&mut counts, w, 0,
|n: int64| n + 1)` is a word count's whole inner step. It exists because the obvious spelling does not
compile: `match get(&m, k) { some(v) => put(&mut m, k, v + 1), ... }` is E0702, because `get` borrows the
map shared and `put` needs it mutably, and the language refuses both at once - correctly, since a `get`
handing out a reference into a table a `put` may rehash would be a dangling read. `update` does the read
and the write in that order inside one call, so no caller holds one across the other.

`hash_string` and `hash_int` are 32-bit FNV-1a and a 32-bit mix because the language's integer maths is
CHECKED - a 64-bit FNV step overflows and traps, and a hash that traps on a long string is worse than a
weaker one. `hash_float` hashes the value's decimal text, because there is no bit-cast in the language
yet; it is correct and slow, and it says so rather than being discovered in a profile.

`tests/std_map_generic.test.js` runs one program on the interpreter, js, wasm and llvm and asserts the
same eight lines on all four, including the capacity after every one of fourteen inserts - a map that
never rehashed is correct and quadratic, so correctness alone would pass forever.
`tests/std_map_values.test.js` does the same for a struct value, a `Vec<string>` value and a struct key,
and checks the prelude's `Map` still answers in the same program. `tests/leak_map_values.test.js` pins
what a map of owned strings costs per fill against a control with the same strings and no container, so
the container's own share is the number that can move.

## Bundled Ruu modules: `set`

`Set<T>` is generic over its element - the prelude's `StrSet` pinned to strings is the thing it lifts.
It is the same table the `map` module uses with no value half: open addressing, a load factor of 3/4,
double-and-rehash, and the same in-place rebuild. `add` answers whether the element was new, so counting
distinct values is one call inside the loop rather than a `has` followed by an `add`:

```ruu check
import map;
import set;

fn main() {
  var seen: set::Set<string> = set::new(|a: string, b: string| a == b, map::hash_string);
  var words: Vec<string> = Vec::new();
  words.push("red");
  words.push("blue");
  words.push("red");
  words.push("green");
  var distinct: int64 = 0;
  var i: uint64 = 0;
  while i < words.len() {
    if set::add(&mut seen, words[i]) { distinct += 1; }
    i += 1;
  }
  print(to_string(distinct) + " " + to_string(set::len(&seen)) + " " + to_string(set::has(&seen, "red")));
}
```

`remove` answers whether the element was there. `items_of` copies the elements out in insertion order,
and `difference(a, b)` answers a set of `a`'s elements that are not in `b`, keeping `a`'s order and
carrying `a`'s equality and hash, so the result is a set a program keeps using rather than a snapshot.
`set::from_items(&items, eq, hash)` answers a set of a list with the duplicates dropped, and
`set::new_string()` is the string set without a closure spelled out. `union(a, b)` keeps `a`'s order and
then the elements only `b` has, `intersection(a, b)` keeps `a`'s order, and `is_subset(a, b)` is true
when every element of `a` is in `b` - including the empty set, which is a subset of anything.
The element type is whatever the program says, with its own equality and hash - the same two functions
`map::new` takes, and the four `hash_*` functions in the `map` module cover the builtin key types.

`tests/std_set_generic.test.js` runs one program on the interpreter, js, wasm and llvm and asserts the
same six lines on all four: a string set, a struct element with the caller's own equality, the capacity
after every one of fourteen adds, and a difference.

## Bundled Ruu modules: `duration`

A span of time as an exact number of milliseconds (`import duration;`), pure Ruu, so the same value
prints the same on every backend. `Duration` has `from_millis`, `from_seconds`, `from_minutes`,
`from_hours`, `from_days`, `plus`, `minus`, `negate`, `abs`, `is_zero`, `compare` (negative, zero or
positive, so `colls::sorted_with` takes it with no adapter) and `between_millis(from_ms, to_ms)` for
two instants that stay plain int64 from `time::now_millis`. Two text forms: `to_string` writes
`1h 30m`, `2s 250ms`, `-1m 5s` and `0ms`, and `to_compact` writes `1h2m5s250ms`. Millisecond
arithmetic is the language's checked arithmetic, so a duration that overflows an int64 is an error
rather than a wrapped number.

```ruu
import duration;

fn main() {
  let a = duration::from_hours(1);
  let b = duration::from_minutes(45);
  print(duration::to_string(&duration::plus(&a, &b)));
  print(duration::to_compact(&duration::minus(&a, &b)));
  print(to_string(duration::compare(&a, &b)));
  let start: int64 = 1767225600000;
  print(duration::to_string(&duration::between_millis(start, start + 90000)));
}
```

```text
1h 45m
15m
1
1m 30s
```

`tests/duration_type.test.js` pins every text form and every unit on js and llvm, byte-identical.

### json

`parse`, `stringify`, `stringify_pretty`, `kind`, `null`, `bool`, `int`, `float`, `str`,
`arr`, `obj`, `as_int`, `as_float`, `as_string`, `as_bool`, `array_len`, `object_len`,
`object_keys`, `get`, `at`, `is_null`.

The tree is `enum JsonValue { Null, Bool(bool), Int(int64), Float(float64), Str(string),
Arr(JsonArray), Obj(JsonObject) }`, with `struct JsonArray { items: Vec<JsonValue> }` and
`struct JsonObject { keys: Vec<string>, vals: Vec<JsonValue> }`.

Parsing is strict RFC 8259: no comments, no trailing commas, no `NaN`/`Infinity`, no single
quotes, no leading zeros, and duplicate object keys are rejected (keeping both would make a
round trip change the document). An integer that does not fit `int64` is an error rather than
a silent rounding. Printing a float that is integral writes `2.0`, so `parse(stringify(v))`
gives back the same kind of number; that suffix is only added to a plain decimal form, so an
exponent form stays `1e+21` rather than becoming the invalid `1e+21.0`. Nesting deeper than
200 levels is refused.

### binary

`len`, `u8`, `get`, `slice`, `concat`, `repeat`, `zero`, `copy`, `from_utf8`, `to_utf8`,
`hex_encode`, `hex_decode`, `base64_encode`, `base64_decode`, `xor`, `compare`, `equal_ct`,
`u32_be`, `u32_from_be`, `u64_be`, `u64_from_be`.

Hex and base64 are written out by hand, not delegated to the host. `to_utf8` is strict: an
invalid byte sequence is `Err('binary::bad_utf8')`, not U+FFFD, and `from_utf8` is strict in
the other direction: text with an unpaired surrogate has no UTF-8 encoding and is refused
rather than written as a replacement character. A NUL byte in the input is `std::nul_in_string` and it answers before the encoding does, because a
string holds no U+0000 on any backend (SPEC S2.7); `bytes` is the type that keeps it. `to_utf8`
keeps a leading byte order mark as the
character U+FEFF, while `fs::read_text` and the `net::` bodies drop it. `base64_decode` accepts only canonical
text: padding is required where the length calls for it and the unused padding bits must be
zero. `equal_ct` compares in constant time (see the caveat in docs/CRYPTO.md). `u32_be` and
`u64_be` take the whole unsigned range of their width and the `_from_be` counterparts return
it. `u8` is the one-byte constructor: it takes a `uint8`, so a value over 255 is refused by the
checker before the program runs (`E0210`, naming the range) rather than truncated, and the
implementations range-check as well for a value that arrives through a cast.

### testing

`eq_int`, `eq_string`, `eq_bool`, `eq_bytes`, `eq_decimal`, `eq`, `check`, `fail`, `describe`,
`passed`, `require`.

The `eq_*`/`check`/`fail` helpers return `Result<()>` with code `test::failed`, so a program
can collect failures and print a report. `require` raises a language-level trap, which is what
`ruu test` already reports as the failure of one test.

### image

`img::decode(bytes)` answers a handle above 0, or 0 when the bytes are not a PNG or JPEG;
`img::width(h)`, `img::height(h)` and `img::px(h, x, y)` (RGBA as `r<<24|g<<16|b<<8|a`, 0 outside
the image) read it, `img::blit(h, dx, dy, dw, dh)` draws it into the gfx framebuffer at (dx, dy),
scaled by nearest neighbour to dw x dh, with its alpha respected (1 when drawn, 0 for a bad handle or a
target with no framebuffer), `img::blit_rect(px, w, c0, r0, cols, rows, x, y)` does the same for a visible
rectangle of a `Vec<uint32>` of `r<<24|g<<16|b<<8|a` pixels (the path `comp::blit_img` takes: one call
per sprite instead of one per pixel, through the same row blend, with the clip arithmetic left in Ruu),
`img::blit_rect_scaled(px, w, h, dw, dh, c0, r0, cols, rows, x, y)` does the same for a
nearest-neighbour scaled draw (source column `(c * w) / dw`, the rule `img::blit` uses), and
`img::free(h)` releases the pixels.
`img::encode_png(h)` and `img::encode_jpg(h, quality)` go the other way: they take a decoded image and
answer its bytes as a PNG or a JPEG (`bytes`, or `Err(img::encode_failed)` when the encoder refuses,
`Err(img::bad_handle)` for a handle that is not there). The result is a bytes block, not a string: a
PNG carries NUL bytes by nature, and a string would stop at the first one. The encoder writes through
`stbi_write_png_to_func` into a growing buffer, so it needs no `FILE*` and no stdio on any target.
Encoding is native (the same vendored stb_image_write) and llvm-only, with the same refusals as
decoding: the interpreter and the js backend trap with `img::unsupported_backend` and the wasm
backend refuses at build time. Decoding is native (vendored
stb_image) and only the llvm backend has it: the interpreter and the js backend trap with
`img::unsupported_backend`, and the wasm backend refuses the call at build time with a located
`E-BACKEND` naming it (a wasm module cannot call a native archive). A handle left unclosed is the
E-A120 audit warning.

### text

Shaping and rasterizing text with vendored FreeType, HarfBuzz and SheenBidi. Positions are 26.6
fixed point (divide by 64). `text::font_load(bytes)` answers a handle (0 when the bytes are not a
font); `font_glyphs(h)`, `font_ascent/descent/height(h, px)`; `shape(h, px, s)` answers a run
handle in visual order with bidi resolved, read by `run_len`, `run_width`, `run_rtl`,
`run_gid/xadv/xoff/yoff/cluster(run, i)`; `glyph_render(run, i)` answers an A8 coverage bitmap
read by `bm_w/h/left/top` and `bm_px(bm, x, y)` (0..255); `font_free`, `run_free` and `bm_free`
release. Native on the llvm backend only: the interpreter and the js backend trap with
`text::unsupported_backend`, and the wasm backend refuses the call at build time with a located
`E-BACKEND` naming it. A handle left unclosed is the E-A120 audit warning.

### sql

`open`, `close`, `exec`, `prepare`, `bind_null`, `bind_int`, `bind_float`, `bind_text`,
`bind_bytes`, `clear_bindings`, `step`, `reset`, `finalize`, `changes`, `last_insert_id`,
`errmsg`, `column_count`, `column_name`, `column_type`, `column_int`, `column_float`,
`column_text`, `column_bytes`, `libversion`.

The low-level SQLite engine (the vendored amalgamation, linked by the llvm backend on the host
and on Android once `compiler/backend/vendor/sqlite/build.sh` has produced the archive for that
target; the archive is not committed, and a missing one is a named build error, not a link
failure). `grep -rn 'a missing one is a named build error' docs` finds this sentence and this line
when the archives are committed. These are the plumbing of the `sqlite` module below; programs
should `import sqlite;` rather than call `sql::` directly. On the interpreter and the js backend
every one answers `Err(sql::unsupported_backend)`; the wasm backend refuses the build.

### zip

`gzip`, `gunzip`, `zlib`, `deflate`, `inflate`, plus `open`, `count`, `name`, `size`, `find`,
`read`, `close`, `create`, `add`, `finish`, `abort` for zip archives. A program calls the module
(`import zip; zip::gunzip(body)?`); the `mz::` names under it are the engine calls it is written on,
and they are in `std/signatures.js` for the same reason `sql::` is: the module defaults the level
and turns the codes into Results, and a program that needs a level or a handle can reach them.

The engine is miniz 3.0.2 (public domain, one amalgamation) in `compiler/backend/vendor/miniz`,
linked by the llvm backend on the host and on both Android ABIs and by the wasm backend for
wasm32-wasi, so host, wasm and Android run the same C. That last column is a run and not a
build: CI's device job runs `examples/android-zip` on an emulator and checks that the phone's
decompressed bytes are the host build's own - 114 of them, sha256 `8d988046e50a...` (run
48867713591). gzip is the one container miniz does not
carry ("No support for gzip headers" in its manual), so the 10-byte header and the CRC32/ISIZE
trailer are written and read around miniz's raw deflate, with miniz's `mz_crc32`; reading verifies
both trailer fields, so a corrupt or truncated download fails as `Err(zip::truncated)` or
`Err(zip::bad_data)` instead of yielding the wrong bytes. `gunzip` sniffs the two-byte magic, so an
HTTP `Content-Encoding: gzip` body and a zlib blob (what PNG carries) both go through it.

MINIZ_NO_TIME is part of the build: a gzip header carries mtime 0 and a zip entry carries
1980-01-01, so the same call produces the same bytes on every backend and every run. `tests/zip.test.js`
compares the host's and wasm's compressed bytes character for character on that. Decompression is
capped at 256 MiB of output, and a zip entry is checked against its DECLARED size before anything
is decompressed (a zip bomb is a small archive whose entry claims four gigabytes).

The archives are not committed (`build.sh` writes `libminiz-<target>.a` next to it); a missing one
is built on first use into the per-user cache the way stb's is, and a target with no archive gets
the build instruction instead of a linker error.

The five stream functions work on all four backends: the interpreter and the js backend run node's
zlib, a different encoder of the same format, so their compressed bytes are not identical to
miniz's and nothing compares them across that line - either side reads the other's output. The
archive functions (`open`, `count`, `name`, `size`, `find`, `read`, `close`, `create`, `add`,
`finish`, `abort`) need miniz's central-directory reader, and on the interpreter and the js backend
they answer `Err(zip::unsupported_backend)`; `tests/zip.test.js` pins that code on both.

### sdl

`init`, `quit`, `driver_count`, `driver_name`, `current`, `version`, `error` over the vendored SDL3
3.4.22 in `compiler/backend/vendor/sdl3`. A program calls the module (`import sdl; sdl::init()?`);
the `sdl3::` names under it are the engine calls it is written on, in `std/signatures.js` for the
same reason `mz::` and `sql::` are.

**This one is host-only, and that is the vendor's limit rather than a missing archive.** SDL3's
browser target is Emscripten rather than wasi, and its Android build expects the NDK, so the vendored
tree carries one configuration and it is Linux. A cross target is refused with a sentence naming
that; the interpreter and the js backend answer with a located error naming
`sdl::unsupported_backend`. Nothing here is proved on a phone or in a browser, and the column in
`docs/STDLIB-GAPS.md` says so.

What the run proves is the driver column: four video drivers compiled in (x11, offscreen, dummy,
evdev), `sdl::init()` succeeding under `SDL_VIDEODRIVER=offscreen`, `sdl::current()` answering
`offscreen`, and `sdl::version()` answering `3.4.22`. **A window is a documented gap, not a claim**:
opening one needs a display, this machine has no X server and no `libX11.so.6`, and the X11 driver is
therefore present in the list and never initialised here.

X11 is loaded at run time rather than linked: the archive has no undefined Xlib symbol, a program
links it with no `-lX11`, and `SDL_VIDEO_DRIVER_X11_DYNAMIC` names `libX11.so.6`.

### regex

`compile`, `compile_with` (options `CASELESS`, `MULTILINE`, `DOTALL`, `EXTENDED`), and on a compiled
pattern `find`, `find_from`, `is_match`, `group`, `group_named`, `groups`, `free`; plus `find_all`,
`replace_all` and one-off `is_match`/`find` written in Ruu. Spans are BYTE offsets, which is what
`string::slice` takes, so a match never splits a character.

The engine is PCRE2 10.45 (8-bit code units, Unicode on) in `compiler/backend/vendor/pcre2`, built by
PCRE2's own documented no-autotools path - the distributed `config.h` and `pcre2.h`, the distributed
character tables, the source list from `NON-AUTOTOOLS-BUILD` - so there is no configure, no CMake and
no header generated at build time. Four archives build in about 28 s (host 1.72 MB, android-arm64
1.58 MB, android-x86_64 1.72 MB, wasm32-wasi 0.96 MB). JIT is off: it needs writable-executable
memory, which Android refuses for an app's own pages on many devices and which wasm has no notion of.

**The dialect is PCRE2 syntax, and that is a language decision.** The ten constructs below are
accepted by PCRE2 and rejected by ECMAScript's RegExp, which is the only other engine involved:

| PCRE2-only | what it is |
| --- | --- |
| `a++` | possessive quantifier |
| `(?>a+)b` | atomic group |
| `[[:alpha:]]+` | POSIX character class |
| `(?i)abc` | inline flags (use `compile_with` and `CASELESS` instead) |
| `a\Kb` | `\K`, reset the match start |
| `(?R)` | recursion |
| `\Qa.b\E` | literal quoting |
| `(?s).+` | inline dot-all (use `DOTALL`) |
| `\h+` | horizontal whitespace |
| `\Aabc\z` | absolute anchors |

The shared core - literals, classes, greedy and lazy quantifiers, groups, alternation, `^` `$`,
`\d` `\w` `\s` `\b`, named groups with `\k<name>`, backreferences, lookahead, lookbehind and
`\p{...}` - behaves the same on all four backends. The interpreter and the js backend run node's
RegExp, and a pattern that uses one of the ten constructs above is refused there at compile time with
`Err(regex::unsupported_syntax)` naming the construct, rather than run on an engine that would match it
differently. A pattern neither engine can compile is `Err(regex::bad_pattern)`; a handle used after
`free` is `Err(regex::bad_handle)`.

**Two engine differences that are fixed rather than documented.** `$` in PCRE2 also matches before a
final newline and in ECMAScript it does not, so the js side rewrites an unescaped `$` (outside a
character class, with `MULTILINE` off) to the zero-width lookahead `(?=\n?$)`, which has PCRE2's
meaning and leaves the span unchanged. And spans are BYTE offsets on every backend - node answers
UTF-16 indices and they are converted at the boundary - so `regex::text_of` slices bytes and a match
after non-ASCII text comes back as its own text. `tests/regex_equivalence.test.js` asserts eleven
lines, each a place two engines are most likely to disagree, byte for byte on llvm, wasm, the
interpreter and js; `tests/regex.test.js` pins the example and both halves of the dialect.

**`\w`, `\d` and `\b` are ASCII on every backend, on purpose.** PCRE2 is compiled with
`PCRE2_UTF` and without `PCRE2_UCP`. With UCP, `\w` would match Arabic letters on the native
backends and not in the js backend - right on one, wrong on the other, with nothing to say so.
`\p{L}` is the explicit way to ask for a Unicode class and it behaves the same in both engines.

The Android column is the same idea on a phone: CI's device job runs `examples/android-regex` on an
emulator and gets `records=3`, `arabic_word=true`, `arabic_w=false`, `masked=a#b#c#` - `\p{L}`
matching Arabic while `\w` does not is `PCRE2_UCP` off in the device build exactly as it is on the
host, which is the one result a build-verified claim could not have produced (run 48867713591).

**A quantifier is written with doubled braces.** A Ruu string interpolates `{expr}`, so `\d{4}` in a
pattern is `\d{{4}}` in source. This is the same rule that makes a diagnostic point at an
interpolation hole, seen from the other side; write `{{` and `}}` for literal braces anywhere in a
string.

### float

`float::` is the exact side of IEEE-754 float64: 21 functions, and every one of them is an
operation that a machine instruction computes exactly. That is why the digits a program prints are
the same on the interpreter, the js backend, native and wasm. Every function is total: nothing
traps and a NaN propagates. `math::` stays the integer and decimal side (plus the float helpers that
stop the program on a non-finite argument); reach for `float::` when the value can be anything.

Constants: `pi`, `e`, `epsilon`, `max_value`, `min_positive`, `infinity`, `nan`.
Classification: `is_nan`, `is_finite`, `is_infinite`, `sign` (NaN in, NaN out; `-0.0` keeps its
sign). Rounding: `abs`, `floor`, `ceil`, `trunc`, `round` (halves away from zero, C's `round`),
`round_half_even` (C's `rint` in the default rounding mode), `fract` (`x - trunc(x)`). Roots:
`sqrt`. Interpolation: `lerp(a, b, t)` and `clamp(x, lo, hi)`, which answers NaN when the bounds are
reversed.

A value out of the domain is the IEEE answer, not an error: `sqrt(-1.0)` is NaN,
`floor(infinity)` is Infinity, `clamp(nan, 1.0, 2.0)` is NaN. Ask `float::is_nan` or
`float::is_finite` before printing one.

**The transcendentals are not here.** `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `exp`,
`exp2`, `log` (natural), `log2`, `log10`, `pow`, `cbrt`, `hypot`, `deg_to_rad` and `rad_to_deg` live
in the plain-Ruu module `fmath` (`import fmath;`, below). Asking each backend's own libm for them
would make `exp(1.0)` differ in the last bit between the interpreter, the JavaScript engine, the
native build and wasm, and a language that answers the same question two ways is not worth much.
`fmath` is one algorithm written in Ruu, so all four backends agree by construction. The cost is
speed, and it is a deliberate trade: no native fast path goes into the backends for these unless it
can be proven bit-equal to the Ruu one. `sqrt` is the exception, because the hardware instruction
gives the exact answer and every engine returns it.

`tests/stdruu/fmath_pure.ruu` pins the exact bits `fmath` produces, and
`tests/std_llvm/float_math.ruu` does the same for `float::`.

### path

`path::` is lexical: it never touches the filesystem, so a path that does not exist is still a
path. Every function speaks the forward-slash form on every platform (`fs::` accepts it on Windows
too), `..` is resolved by text alone, and an empty path normalizes to `.`.

`normalize`, `is_absolute` (starts with `/`), `file_name`, `extension` (without the dot; empty for
`a.`, for `.bashrc` and for a name with no dot), `stem` (`b.tar` for `b.tar.gz`), `parent` (POSIX
`dirname`: `.` for `a`, `/` for `/a` and for `/`), `with_extension(p, ext)` (a leading dot in `ext`
is allowed, an empty `ext` removes the extension), `components` (a `Vec<string>`, with `/` as the
first element of an absolute path), and `separator` (the host's main separator: `/` everywhere
except Windows, where it is `\`).

There are no drive letters here: on Windows `C:/a` is a relative path whose first component is
`C:`. `fs::join`, `fs::basename` and `fs::dirname` are the older trio over the same idea; they
answer for real paths and are kept for the programs that already use them.

### rand

`rand::` is a seedable pseudo-random generator: xoshiro256** (Blackman and Vigna, 2018), 64-bit
output, period 2^256 - 1, seeded through splitmix64 from the OS entropy source on first use. There
is one global stream per program.

`seed(int64)` makes the sequence repeatable, and the same seed gives the same numbers on all four
backends. `int_in(lo, hi)` is uniform and inclusive (`Result<int64>`), `pick(n)` is uniform in
`0..n-1`, `float01()` is uniform in `[0, 1)` with 53 bits, `bool()` is one bit, and
`shuffle_int(Vec<int64>)` is a Fisher-Yates shuffle that returns a new Vec.

Uniform means unbiased: `int_in` and `pick` reject the short tail of the 64-bit range instead of
taking a remainder, so no value in the range is more likely than another.

Stated quality: **not cryptographic**. An observer who sees a few outputs can predict the rest.
For keys, tokens, nonces and salts use `crypto::random_bytes` or `crypto::random_secret`, which
come from the OS CSPRNG.

## Bundled Ruu modules: `sqlite`

`import sqlite;` gives a small SQL database in one file or in memory, on top of `sql::`.
The SQLite archive is not committed; build it with `compiler/backend/vendor/sqlite/build.sh`.
When the archive is committed, remove this sentence and the two that repeat it:
`grep -rn 'The SQLite archive is not committed' docs`.
`open(path)` / `open_memory()` answer a `Db`; `exec` runs statements, `exec_params` and
`query` bind parameters (`sqlite::int/float/text/blob/null`), `prepare` gives a reusable
`Stmt` (bind, step, row, reset, close). `query_one` answers `?Row`, `query_into` maps rows
to your own struct type with a closure, `query_maps` answers `Vec<StrMap>` for dumps.
`transaction` runs a closure between begin and commit, rolling back on Err. Rows read by
column name (`row.int("id")`, `row.text("name")`, ...) or position (`row.at(0)`), and
`sqlite::show(v)` prints one `Value`. Errors keep the Result shape with codes `sql::open`,
`sql::exec`, `sql::prepare`, `sql::bind`, `sql::step` and SQLite's own message.

## Bundled Ruu modules: `arabic`

`import arabic;` shapes Arabic text in pure Ruu, with no font and no native code, so it runs
identically on the interpreter, js, llvm and wasm. `arabic::shape(t)` maps logical-order
Arabic to presentation forms (contextual letterforms plus the lam-alef ligatures; tashkeel
marks are transparent to joining) and `arabic::display(t)` additionally reverses each
right-to-left run into display order for a left-to-right canvas. Both answer plain strings;
nothing traps. When a real font is loaded the native `text::` shaper (HarfBuzz) is still the
one to use: kerning, mark positioning and glyph ids come from the font. Drawing the shaped
glyphs needs a font engine, which stays native-only (see `GFX.md`).

## Bundled Ruu modules: `bidi`, `shape`, `shapedraw`, `ttfpath`

Three modules carry the text layout that `text::` does natively, written in Ruu so the shaping
and the numbers are the same wherever they run. They answer data, not handles (`text::` answers
handles and needs the llvm backend).

`bidi` (no imports): `is_rtl(t)`, `para_dir(cps)`, `bidi_levels(cps)`, `mirror_rtl(cps, levels)`,
`display_order(cps)`, `mirror_of(cp)`, `bidi_hidden(cp)`. These were `kittext::` functions.

`shape` (imports `ttf` and `bidi`; builds on every backend, wasm included): `layout_rtl`, `layout_ltr` (a `Vec<int64>` of gid, x, y
triples in 1/256 px), `measure_rtl`, `measure_ltr`, `wrap_ltr`, `wrap_rtl`, `shape_arabic`,
`codepoints`. It no longer draws.

`shapedraw` (imports `shape`, `gfx`, `paths`; llvm targets only): `draw_rtl`, `draw_ltr`,
`draw_paragraph_ltr`, `draw_paragraph_rtl`. These were `shape::draw_*`; the ink is byte-identical.
A text size is 1 to 65535 px. The glyph mask cache packs the size into 16 bits of its key, so a
size outside that range is refused by name, before anything is drawn, rather than packed.
`ttf` helpers `gb`, `i16`, `i32`, `rdiv`, `isqrt64`, `subr_bias`, `idx_count`, `idx_start`, `idx_len` and `cff_private` are `pub` only so `ttfpath` can call them. They are the module's internal surface, exposed for `ttfpath`, not API: do not call them from a program, and expect their signatures to change without notice.

`ttfpath` (imports `ttf` and `paths`): `glyph_path`, `cff_glyph_path`, `cff_glyph_ok`, the outline of a glyph as
a `paths::Path`. They were `ttf::` functions; `ttf` itself now reaches no canvas.
A program that still calls `shape::draw_ltr` or `ttf::glyph_path` fails to compile with a located unknown-function error.

## Bundled Ruu modules: `text`, `vecs`

Two more libraries ship with the compiler, written in Ruu on top of the natives above, so they
behave the same on the interpreter, js, llvm and wasm. `import text;` or `import vecs;`; a
program's own file of the same name wins.

`text`: `strip_prefix(s, p) -> ?string`, `strip_suffix(s, p) -> ?string`,
`split_once(s, sep) -> ?(string, string)`, `rsplit_once`, `is_blank(s)`, `truncate(s, n)`,
`words(s) -> Vec<string>`, `join_int(&Vec<int64>, sep)`. Indices count code points. A missing
prefix, suffix or separator is `none`, never an error.

`vecs` (all take `&Vec<T>` and leave it unchanged): `reversed`, `fold`, `any`, `all`,
`count_where`, `position`, `chunks`, `sum_float`, `min_float`, `max_float`. The last two give
`none` for an empty Vec. `examples/lib/text_vecs.ruu` uses every function.

## Bundled Ruu modules: `agents`, `agents_http`, `agents_replay`

`agents` is the conversation a program keeps and the one call that advances it. It imports nothing, so
a program that brings its own model client never links a network stack it does not use - and on js and
wasm a network dependency is one a program may not have.

```ruu check
import agents;

fn canned(c: &agents::Conversation) -> Result<agents::Reply> {
  return core::ok(agents::reply("the answer is 42"));
}

fn main() -> Result<()> {
  var c = agents::new("you are terse");
  agents::user(&mut c, "what is the answer?");
  let text = agents::complete(&mut c, canned)?;
  print(text);
  print(to_string(agents::len(&c)));
  return core::ok(());
}
```

THE CLIENT IS A PARAMETER: `complete(&mut c, client)` takes `fn(&Conversation) -> Result<Reply>`, and
that signature is the whole contract - the client sees the conversation and returns a reply, and can do
nothing else. Four reasons, and the first two are the ones that matter:

- A provider changes - a URL, a JSON shape, an auth header - and the change lands in one small function,
  not in the program and not in this module.
- A client with state (a retry count, a cache) is a closure that captures it, so the language already
  covers the case a trait object would be reached for - and a trait object over an enum does not build
  on llvm or wasm today, so a core library built on one would be a library with two backends missing.
- Every path, the failure path included, is driven by a canned function with no network and no key.
- A program can keep several clients and pick one per call.

`complete` appends the assistant turn itself on success, so the history a program keeps cannot drift
from the calls it made. On a failure it appends NOTHING and returns the client's error unchanged: a
conversation that recorded a reply it never got would replay as a different run.

`history(&c)` gives a `Vec<agents::Message>` (`role` and `text`, both public), `role_name(r)` gives the
word for a role, `transcript(&c)` renders the conversation one turn a line for a person, and
`prompt(&c)` renders the same conversation on ONE line - which is what a replay step records, because a
replay line is `<kind>\t<payload>\t<result>` and a tab or a newline in a field is refused by the format.
A model answers in paragraphs, so `agents_replay` escapes backslash, tab and newline on the way into a
step and unescapes on the way out (`agents_replay::escape` / `unescape`), and the round trip is
byte-identical: a three-paragraph reply with a tab in it replays exactly.

`agents_http::client(url)` is the one client that uses the network: it posts `agents::prompt(c)` as
text/plain and hands back the body as both the reply text and the raw body. That is deliberate - every
hosted provider wants a JSON request and a JSON reply, and encoding one here would be a client that is
wrong for every provider at once. It is the worked example a provider module is written from.

`agents_replay` is the pair that makes an agent run deterministic, and it is why this library can be
tested with no model at all: `record_client(session, inner)` runs a real client and records the
conversation it saw and the reply it got, one step per model call; `replay_client(session)` answers
from the transcript and calls nothing. A replay that diverges - a different conversation at that step,
a step the transcript does not have, a transcript with steps the run never asked for - fails with the
step named (`replay::diverged`, `replay::short`, `replay::extra`), because a replay that tolerated a
mismatch would be a test that passes for the wrong run.

WHAT THIS DOES NOT DO, so nobody assumes it is broken rather than absent: no streaming - the HTTP client
returns a whole body, and a streamed reply is a client that writes its own transport. Tool calling
lives next door in `tools` (below), because a program that only wants to talk to a model should not
link a registry.

## Bundled Ruu modules: `tools`

`tools` is the registry a model's tool calls run against, and the loop that runs them. It imports
`agents` and never the other way, so the conversation type stays the base and a program that does not
use tools never links this module.

```ruu check
import agents;
import tools;

fn add_run(args: string) -> Result<string> {
  let v = json::parse(args)?;
  let a = json::as_int(json::get(v, "a") ?? json::int(0))?;
  let b = json::as_int(json::get(v, "b") ?? json::int(0))?;
  return core::ok(to_string(a + b));
}

fn scripted(c: &agents::Conversation) -> Result<agents::Reply> {
  if agents::len(c) == 1 {
    var calls: Vec<agents::ToolCall> = Vec::new();
    calls.push(agents::call("add", "\{\"a\":2,\"b\":40\}"));
    return core::ok(agents::reply_calls("", calls));
  }
  return core::ok(agents::reply("the answer is 42"));
}

fn main() -> Result<()> {
  var reg = tools::new();
  tools::add(&mut reg, tools::tool("add", "add two integers", "SCHEMA", add_run));
  var c = agents::new("be brief");
  agents::user(&mut c, "what is 2 + 40?");
  let answer = tools::run(&mut c, scripted, &reg, 4)?;
  print(answer);
  return core::ok(());
}
```

ONE SHARED HANDLER SIGNATURE, AND IT IS THE WHOLE DESIGN: every handler is
`fn(string) -> Result<string>` - the arguments arrive as the provider wrote them, the result leaves as
text - so a registry is a `Vec<Tool>` whatever the tools' parameter structs are, and dispatch is a
lookup by name. No trait object, which matters because a trait object over an enum does not build on
llvm or wasm. The typed-ness lives inside each handler, where the checker still enforces it: a handler
parses its own arguments with `json::` and calls its own function with a real struct. `agent_tool`
builds the schema from that same struct, so the schema and the handler cannot drift.

THE LOOP IS BOUNDED, and that is not a nicety: a loop with no bound is a hang, and a hang in an agent
library is the worst failure shape there is because it looks like a slow model. `run(c, client,
registry, max_steps)` refuses when the budget runs out and NAMES THE LAST CALL it made, and a tool that
is not registered is refused with the list of what is registered - because a model calling a tool that
does not exist is the most common failure in a loop, and "no such tool" alone leaves the reader
guessing between a typo and a tool that was never added.

EVERY TOOL CALL AND EVERY RESULT LANDS IN THE CONVERSATION as its own `Role::Tool` turn, which is what
makes a recorded run replay end to end: a model call, a tool call, the tool's result, the next model
call. `agents_replay` records the whole reply - its text and the calls it asked for - so a replay sees
the same turns the model did. What a replay does NOT do is skip the tool: the handler runs again,
because the transcript records what the model said, not what the tool did. Replaying with the real
registry runs the real tool, so replaying a run that charged a card charges the card again; that is why
`tools::all` exists and `tools_replay::stub_registry` builds a registry from it whose every handler
answers with a recorded marker and calls nothing. A tool that touches no world needs no stub, and
proves itself deterministic by producing the same turn twice.

## Bundled Ruu modules: `fmath`, `colls`

Two more plain-Ruu libraries (`import fmath;`, `import colls;`), identical on all four backends.
None of their functions traps.

`fmath` (float64) is where the transcendental functions live: they are plain Ruu source, one
algorithm that runs on every backend, so `sin(1.0)` and `exp(1.0)` are bit-identical on the
interpreter, the js backend, native and wasm. `float::` does not have them (see "float" above).

Rounding and classification: `floor`, `ceil`, `trunc`, `round` (halves away from zero),
`round_half_even` (ties to even), `fract`, `is_nan`, `is_finite`, `is_infinite`, `is_whole`,
`sign`, `abs`, `copysign`. NaN and the infinities pass through unchanged (`fract` of an infinity is
NaN); a whole-number float (|x| >= 4e15) is returned as is; the sign of zero is kept.
Roots and powers: `sqrt`, `cbrt`, `pow(x, y)` (C99: `pow(1, NaN)` is 1, `pow(-1, +-infinity)` is 1,
and an infinite exponent is decided by |x| alone), `powi(x, n)`, `exp`, `exp2`, `expm1`, `log`
(natural), `log1p`, `log2`, `log10`, `log_base(x, b)`, `hypot`. Trigonometry: `sin`, `cos`, `tan`,
`asin`, `acos`, `atan`, `atan2(y, x)`, `sinh`, `cosh`, `tanh`, `asinh`, `acosh`, `atanh`,
`deg_to_rad`, `rad_to_deg`. Interpolation and range helpers: `lerp`, `clamp(x, lo, hi)`,
`saturate`, `step`, `smoothstep`, `inverse_lerp`, `remap`, `wrap`, `wrap_angle`, `angle_delta`,
`min`, `max`, `min3`, `max3`, `fmod`, `round_to(x, places)`, `approx_eq`, `is_close`, `fma`.
Constants: `epsilon()`, `max_value()`, `min_positive()`, `infinity()`, `nan()`, which give exactly
what the `float::` constants of the same name give.

`clamp` gives NaN when `lo` or `hi` is NaN or `lo > hi`; `min`/`max` let a NaN argument lose.
`tests/stdruu/fmath_pure.ruu` pins the exact value of every transcendental above and the domain
answers, so a change of one unit in the last place fails on all four backends.

`colls` (take `&Vec<T>`): `min_string`, `max_string`, `mean_float`, and the rest of the module is
listed by family in `compiler/stdruu/colls.ruu` - sorting (`sort_by`, `sort_by_key`, `sorted_with`,
`sorted_ints`/`sorted_floats`/`sorted_strings`), searching (`binary_search_*`, `lower_bound_ints`,
`upper_bound_ints`), grouping and keyed views (`group_by_string`, `associate_by_string`,
`distinct_by_string`, `distinct_by_int`), rearranging (`take`, `drop`, `chunk`, `windows`,
`rotate_left`, `rotate_right`, `split_at`, `insert_at`, `remove_at`, `zip_vecs`, `flatten_vecs`,
`zip_with_next`, `reverse`), predicates (`count_if`, `all`, `any`, `find_index_by`, `contains`,
`index_of`, `dedup`, `count_distinct`), and the numeric summaries (`sum_int`, `sum_float`, `min_*`,
`max_*`, `mean_float`, `median_float`, `variance_float`, `stddev_float`, `percentile_float`,
`cumulative_sum_int`, `argmin_int`, `argmax_int`). The empty-Vec answers are `none`, never an error.
`examples/lib/fmath_colls.ruu` uses every function.

Two of them are the counter idiom, and they exist because the one-line form does not compile: `map_set(m, k, (map_get(&m, k) ?? 0) + d)` moves the map into `map_set` while `map_get` borrows it, which is
`E0700`, so every counting loop needs a temporary. `map_add(m, k, delta)` and
`map_update(m, k, default, f)` keep that temporary inside the callee, so the call site is one line:
`counts = colls::map_add(counts, word, 1)`. Both take the `Map` by value and return the updated map,
like `collections::map_set`, so the argument is unchanged (the Map is persistent) and a caller that
needs the old value keeps it. `map_update` passes `f` the current value, or `default` when the key is
absent, which is what a running maximum, a clamp or a sum of squares wants.
`tests/stdruu/colls_map_update.ruu` holds the absent-key, persistence, current-value and counting-loop
cases on all four backends.

## Bundled Ruu modules: `fmt`

A format string in printf syntax (`import fmt;`), identical on all four backends because it is pure
Ruu: `%s`, `%d`, `%f`, `%%`, with the flags, width and precision a Java or Kotlin program writes -
`String.format("%s: %04d at %.2f", name, n, x)`.

```ruu
import fmt;

fn main() {
  var a: Vec<fmt::Arg> = Vec::new();
  a.push(fmt::text("widgets"));
  a.push(fmt::int(7));
  a.push(fmt::num(3.14159));
  match fmt::format("%s: %04d at %.2f (100%%)", a) { Ok(s) => { print(s) } Err(e) => { print(e.code) } }
}
```

Arguments are typed - `fmt::text`, `fmt::int`, `fmt::num`, `fmt::flag` - because Ruu has no varargs. A
conversion that does not fit its argument is `Err(fmt::bad_arg)`, never a silent coercion.

**Why printf and not `{0}`.** A `{` inside a Ruu string literal starts an interpolation hole, so
MessageFormat's `{1:04d}` is a compile error in the caller's own source ("unexpected ':' in this
interpolation"). `%` is an ordinary character, so printf is the familiar syntax that can be written here.

**Floats are formatted by integer arithmetic**, not by the host's `printf` or `toFixed`: scale by
10^p, round half away from zero, then format the whole and fractional parts separately. The host
routines round differently in the last place between backends, and a formatter that answers differently
per backend is the defect the rest of this library spends its tests removing. Precision is capped at 9
places, because 10^p stops fitting an int64 at 10 and a template asking for more is a template bug
(`fmt::bad_spec`).

**The template is checked at run, not at build.** A string literal's content is not part of its type and
Ruu has no compile-time evaluation, so nothing at build time can see how many verbs a template has; a
literal and a computed template both answer `Err` with a code (`fmt::bad_template`, `fmt::bad_spec`,
`fmt::bad_arg`, `fmt::missing_arg`). Making the literal case a build error needs a general facility, not
a rule about this one function.

## Bundled Ruu modules: `heap`

A priority queue in pure Ruu (`import heap;`), identical on all four backends. A Vec kept sorted
costs O(n) per insert and per removal; a binary heap costs O(log n) for both, O(1) to peek and O(n)
to build from a list. That is the difference between a scheduler that holds a few thousand pending
items and one that does not.

`Heap<T>` is generic over the payload. `new_min()` pops the smallest priority first and `new_max()`
the largest; `push(&mut h, pri, value)`, `pop(&mut h)` (a `?T`, none when empty), `peek_priority`,
`len`, `is_empty`, `push_pop` (push and pop in one sift), `heapify(keys, vals, max)` (O(n) build),
`drain(&mut h)` (every value in queue order, leaving the queue empty), and `top_k(&Vec<int64>, k)`
(the k largest, largest first, in O(n log k) rather than a full sort). The priority is an int64,
and equal priorities drain in the order they were pushed: a sequence number breaks the tie, so a
queue of work comes out in the order it went in.

```ruu
import heap;

fn main() {
  var q = heap::new_min::<string>();
  heap::push(&mut q, 5, "write the report");
  heap::push(&mut q, 1, "answer the client");
  print(heap::pop(&mut q) ?? "nothing left");
  print(heap::pop(&mut q) ?? "nothing left");
  print(heap::pop(&mut q) ?? "nothing left");
}
```

```text
answer the client
write the report
nothing left
```

`tests/stdruu/heap_queue.ruu` covers the ordering both ways, tie stability, heapify, push_pop,
top_k and a 5000-item insert-and-drain.

## Channels, a mutex, and the two examples

Concurrency is not a bundled module: the primitives are language functions (`concurrent::`), and the
two shapes a program usually needs are `examples/concurrency_counter.ruu` and
`examples/concurrency_pipeline.ruu`, which `tests/concurrency_examples.test.js` builds and runs on js
and llvm.

`concurrent::channel_int64(capacity)` returns a `(SenderInt64, ReceiverInt64)` pair;
`send_int64(&tx, v)` blocks while the channel is full, `recv_int64(&rx)` blocks while it is empty,
`try_send_int64` and `try_recv_int64` do not, `clone_sender` makes another counted sender, and the
endpoints close explicitly or when the worker holding them ends. `concurrent::mutex_int64(v)` makes a
`MutexInt64`; `clone_mutex(&m)` shares it, and `mutex_update(&m, f)` holds the lock for a top-level
`fn(int64) -> int64` and stores what it returns. A callback that traps poisons the lock. `atomic_int64`
with `atomic_load`, `atomic_store` and `atomic_add` covers the counter that needs no lock at all.
Workers are real: Node worker threads on js, pthreads on llvm.

```ruu
fn add_one(v: int64) -> int64 {
  return v + 1;
}

fn bump(count: MutexInt64) -> int64 {
  var i: int64 = 0;
  while i < 500 {
    concurrent::mutex_update(&count, add_one);
    i = i + 1;
  }
  return 0;
}

fn main() {
  let count = concurrent::mutex_int64(0);
  let a = concurrent::spawn_mutex_int64(bump, concurrent::clone_mutex(&count));
  let b = concurrent::spawn_mutex_int64(bump, concurrent::clone_mutex(&count));
  concurrent::join_int64(a);
  concurrent::join_int64(b);
  print(to_string(concurrent::mutex_update(&count, add_one) - 1));
}
```

```text
1000
```

Two workers adding one five hundred times each is exactly 1000; a lost update gives less, which is
what the lock is for. Two limits are worth knowing before you write this shape. `mutex_update` takes
a top-level function, never a closure, and a join handle is move-only and cannot be stored in a Vec,
so a worker count read at run time is not expressible yet: the example names its handles instead of
looping over them. `docs/CONCURRENCY.md` has the full contract.

## Bundled Ruu modules: `calendar`

Civil dates in pure Ruu (`import calendar;`), the same on all four backends. `time::` answers the
clock (now, epoch millis, formatting an instant); this answers the questions a program asks about a
date: what weekday it is, what adding a month or a year means, how many days are between two dates,
which ISO week it falls in, and how to read and write `YYYY-MM-DD`.

`Date` is `{ year, month, day }`. `days_from_civil(&d)` gives the day number since 1970-01-01
(negative before it) and `civil_from_days(z)` is its inverse, so a duration is a subtraction.
`weekday(&d)` is ISO 1-7 (Monday is 1), `day_of_year`, `days_between(&a, &b)`, `compare(&a, &b)`,
`add_days(&d, n)`, `add_months(&d, n)` (clamps to the end of the target month: 31 January plus one
month is 28 or 29 February, never 3 March), `add_years`, `start_of_month`, `end_of_month`,
`iso_week(&d)` (a `(week, year)` pair, where the year can differ from the calendar year),
`is_leap`, `days_in_month`, `valid`, `format(&d)` and `parse(text)`.

Nothing traps: `parse` gives none for text that is not a date and for a date that does not exist
(31 February), and `valid` is the same test exposed.

```ruu
import calendar;

fn main() {
  let d = calendar::parse("2026-12-06") ?? calendar::Date { year: 1970, month: 1, day: 1 };
  print(to_string(calendar::weekday(&d)));          // 7, a Sunday
  print(calendar::format(&calendar::add_months(&d, 2)));
}
```

```text
7
2027-02-06
```

`tests/stdruu/calendar_dates.ruu` covers the leap-year rule (1900 and 2000 included), the epoch
and the day before it, a round trip over 200000 day numbers in both directions, ISO week edge cases
(2021-01-01 is 2020-W53, 2026-12-31 is 2026-W53), month clamping, and a walk over every day of 2024.

## Bundled Ruu modules: `files`

The tree operations a program actually performs, written once in Ruu on top of `fs::`
(`import files;`). `fs::` gives one call per system call, and every program then rewrites the same
three things by hand, usually getting one of them subtly wrong.

- `write_atomic(path, text)` writes a sibling temp file and renames it over the target, so the file
  is either its old content or its new content, never half of either. `copy(from, to)` does the
  same for bytes, so an interrupted copy never leaves a truncated destination.
- `walk(root)` lists every file under a directory, sorted, at any depth. `walk_all(root)` includes
  the directories, `tree_size(root)` sums the bytes.
- `read_lines(path)` gives the lines without their endings, `ensure_dir(path)` is true when the
  directory exists afterwards (so calling it on one that is already there is a success), and
  `remove_tree(root)` removes a directory and everything under it.

A failure is `false`, never a trap, and a query on a path that is not there gives an empty Vec or
0. The filesystem is a host capability: these run on the interpreter, the js backend and native
builds, and the wasm backend has no filesystem at all, so the test harness skips them there.

`tests/stdruu/files_tree.ruu` builds a nested tree, writes, rewrites, reads, copies, walks, sizes
and removes it, and checks that the temp files are gone and that a failed write leaves nothing.

## Bundled Ruu modules: `stream`

A reader that walks a file a chunk at a time (`import stream;`), so a file larger than memory can be
read line by line. `files::read_lines` loads the whole file and is the right answer for a small one;
this holds a bounded window instead, so the memory a program needs is set by the chunk size rather
than by the file size.

`open(path)` and `open_with(path, chunk)` give a `Reader`; `read_line(&mut r)` returns `?string` and
`none` at the end. `each_line(path, f)` and `count_lines(path)` are the two conveniences, and
`count`, `failed`, `max_chunk`, `longest` and `bytes_read` report what happened. A line comes back
without its `\n` and without a trailing `\r`, the last line of a file with no trailing newline is
still a line, and a chunk boundary that lands inside a multi-byte character is put back and read
again with the next chunk rather than replaced with U+FFFD. A file that is not UTF-8 fails the reader
(`failed` is true) instead of yielding mojibake.

```ruu
import stream;

fn main() {
  let path = "stream-demo.txt";
  match fs::write_text(path, "first line\nsecond line\nthird line\n") { Ok(u) => {} Err(e) => { print(e.code) } }
  var r = stream::open_with(path, 8);
  while true {
    let line = stream::read_line(&mut r);
    match line { some(s) => { print("[" + s + "]") } none => { break; } }
  }
  print(to_string(stream::count(&r)) + " lines, largest chunk " + to_string(stream::max_chunk(&r)));
  match fs::remove_file(path) { Ok(u) => {} Err(e) => { print(e.code) } }
}
```

```text
[first line]
[second line]
[third line]
3 lines, largest chunk 8
```

An 8-byte chunk is deliberately smaller than the lines: it is the case that gets the boundaries
wrong. `tests/stream_reader.test.js` reads a 100000-line, 3.98 MB file generated from a seed with a
4096-byte chunk and checks the line count, the byte total and a checksum of every line against both a
whole-file pass and a checksum the test computes itself, so the reader is shown to agree with the
file rather than only with another Ruu path.

## Bundled Ruu modules: `csv`

RFC 4180 in pure Ruu (`import csv;`), the same on all four backends. The format looks trivial until
the first field with a comma in it, then the doubled quote inside a quoted field, then a newline
inside one, then the file that ends with a newline and the one that does not.

`parse(text)` gives rows of fields (comma separated, CRLF or LF line endings), and
`parse_with(text, sep)` takes any one-character separator, a tab or a semicolon. Quoted fields may
hold the separator and newlines, `""` inside a quoted field is one quote, an unterminated quoted
field runs to the end of the text (as every other reader does with a truncated file), and a file
that ends with a newline has no empty last record. `format(&rows)` writes comma separated CRLF text,
quoting a field only when it holds the separator, a quote, a CR or LF, or starts or ends with a
space; `format_with(&rows, sep, eol)` picks both. `field(value, sep)` is the quoting rule on its
own, and `header(&rows)` and `column(&rows, index)` are the two readers every program writes for
itself (a row shorter than the column gives `""`).

```ruu
import csv;

fn main() {
  let rows = csv::parse("name,note\nsara,\"likes tea, mostly\"\n");
  print(to_string(csv::column(&rows, 1)));
  print(csv::field("likes tea, mostly", ","));
}
```

```text
[likes tea, mostly]
"likes tea, mostly"
```

Nothing traps and the parser works in code points, so an Arabic field is never split.
`tests/stdruu/csv_records.ruu` covers the plain case, quoted separators and quotes, newlines inside
quotes, CRLF, empty and trailing fields, ragged rows, tab and semicolon separators, Arabic fields,
the quoting decisions, a format/parse round trip, and the header and column readers.

## Bundled Ruu modules: `jsonq`

Reading a JSON document without writing the same accessors in every project (`import jsonq;`),
identical on all four backends because it is plain Ruu over the `json::` natives.

`int_at(v, key, dflt)`, `float_at`, `string_at`, `bool_at`, `array_at`, `strings_at`, `keys_at` are
the field-with-a-default accessors; `int_path`, `float_path`, `string_path`, `bool_path`,
`at_path`, `has_path`, `kind_path` are the same along a dotted path such as `"tls.ca"`;
`require_int`, `require_string` and `require_bool` answer `Result<T>` and fail with
`json::missing` or `json::wrong_kind`, the message naming the path, the kind that was there and the
kind that was asked for.

Two behaviours worth knowing, both of them choices this module makes so the caller does not have to:

- `json::get` traps on a value that is not an object (`expected an object, found string`). That is
  right for a caller that knows it holds an object, and wrong for a path walk, so `at_path` checks
  `json::kind` at every step and answers none - the way a Kotlin `?.` chain answers null.
- a `null` in the middle of a path ends the walk with none, so `require_*` reports it as
  `json::missing` rather than as a wrong kind. A JSON `null` and an absent key mean the same thing to
  a config reader, and telling them apart is what `at_path` is for when it matters.

`tests/stdruu/jsonq_access.ruu` covers every accessor's default, the wrong-kind case, a path into a
non-object, a null in the path, an empty path, arrays with mixed kinds, and both `require_*` errors.

## Bundled Ruu modules: `httpmsg`, `http`

An HTTP/1.x reply you can read (`import http;`), with the parser in pure Ruu, so the same bytes give
the same `Response` on every backend that can build it. `net::http_get` answers the body of a 2xx
reply and nothing else: the status, the headers and the body of a 404 are gone by the time a program
sees them, which is the wrong shape for a client that has to read a `Location`, a `Retry-After` or a
content type.

`parse(bytes)` gives a `Response`: `version`, `status`, `reason`, `headers` (`"Name: value"` in wire
order, the value trimmed) and `body` as bytes. `header(&r, name)` is the first value of a header,
matched without regard to case, `?string` so an absent header is `none` and a present empty one is
`""`; `headers(&r, name)` is every value in wire order, for the headers that repeat; `body_text(&r)`
is the body as text, `Err("http::not_utf8")` when it is not UTF-8, because a body that is an image or
a zip is not text and a mangled string would hide that. `get(url)`, `get_ms(url, ms)`,
`post(url, body)` and `post_ms(url, body, ms)` are the same reply over a socket, the wait in whole
milliseconds (the plain two wait 10 seconds).

Chunked transfer-encoding is decoded, so `body` is the body and not its framing: the size line may
carry an extension, the zero chunk may carry trailers, and a body that stops without the zero chunk
is `Err("http::protocol")` rather than the pieces that arrived. A reply that is not HTTP/1.x, a
status that is not three digits and a header line with no colon are `http::protocol` too. The
transport's own codes (`net::bad_url`, `net::denied`, `net::connect`, `net::tls`, `net::too_large`,
`std::timeout`) pass through unchanged, so a program sees what `net::http_get` would give it.

```ruu
import http;

fn main() {
  match http::parse(binary::from_utf8("HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\n\r\nno such page")) {
    Ok(r) => {
      print(to_string(r.status) + " " + r.reason);
      print(http::header(&r, "content-type") ?? "none");
      match http::body_text(&r) {
        Ok(t) => { print(t) }
        Err(e) => { print(e.code) }
      }
    }
    Err(e) => { print(e.code) }
  }
}
```

```text
404 Not Found
text/plain
no such page
```

The parser is `httpmsg` (`compiler/stdruu/httpmsg.ruu`), and it has no `net::` call in it, so a wasm
build imports it, and so does anything that already has the bytes: a fixture, a file, a fetch in the
browser. `http` is httpmsg plus the transport, one native, `net::_fetch_raw`, internal to the module:
it hands back the reply bytes and judges nothing (no status check, no chunked refusal, no UTF-8
check), which is what lets the reading live in httpmsg once instead of once per backend. A program
that fetches and reads needs one import, `http`; it needs `httpmsg` as well only to name the type in
its own signatures (`httpmsg::Response`), which is why the two are separate rather than mirrored. A
malformed reply is `httpmsg::protocol` and a body that is not text is `httpmsg::not_utf8`, whichever
module the program came in through. `net::` needs sockets and the wasm backend refuses a `net::` call
at build time, so `import http` does not build for wasm and `import httpmsg` does.
`tests/stdruu/http_parse.ruu` covers the parser with canned replies and no socket, on all four
backends; `tests/network.test.js` covers the socket path against a local server on the interpreter,
the js backend and llvm, and holds both wasm facts: httpmsg builds and parses a reply, http is
refused by name.

## Bundled Ruu modules: `unicode`

Grapheme clusters in pure Ruu (`import unicode;`), the same on all four backends. The break tables
come from UCD 17.0.0 and follow the current Unicode version rather than a frozen one: 17.0 narrowed
Extended_Pictographic from 3,537 to 2,848 code points, so an emoji ZWJ sequence built on a symbol
that is not itself an emoji (a chess piece, a plain playing card, a mahjong tile) is two clusters
where it used to be one. RGI emoji sequences are unaffected; `tests/stdruu/grapheme_versions.ruu`
pins both sides. Counting
"characters" by code point is wrong for every Arabic diacritic, every emoji and every flag; this is
the boundary rule that gets it right, generated from the Unicode 16.0 data files
(`compiler/backend/gen_unicode_grapheme.mjs` rebuilds `unicode_data.ruu` from
`GraphemeBreakProperty.txt` and `emoji-data.txt`).

`boundaries(s)` gives the CODE POINT index where each cluster starts - not a byte offset, and only a
`string::slice` index because `string::slice` counts code points too - `graphemes(s)` the clusters
themselves, `grapheme_len(s)` how many there are, `grapheme_at(s, k)` one of them (none past the
end), `slice_graphemes(s, start, end)` a range of them, and `reverse_graphemes(s)` the text
reversed cluster by cluster, so a letter keeps its diacritic and a flag stays one flag.
`code_points(s)` and `is_combining(cp)` are the two pieces the rule is built on.

```ruu
import unicode;

fn main() {
  print(to_string(unicode::grapheme_len("مَرْحَبًا")));   // 5 clusters, 9 code points, 18 bytes
  print(to_string(unicode::graphemes("a🇪🇬b")));          // the flag is one cluster
  print(unicode::reverse_graphemes("مَرْحَبًا"));
}
```

```text
5
[a, 🇪🇬, b]
ابًحَرْمَ
```

`tests/stdruu/unicode_graphemes.ruu` covers the Arabic cases (a letter with a fatha, a shadda
before a vowel, a lam-alef ligature), combining marks, an emoji with a variation selector, a ZWJ
family sequence, regional-indicator flags, CRLF as one cluster, and reversing a mixed string.

## Bundled Ruu modules: `hash`

Checksums in pure Ruu (`import hash;`), the same numbers on every backend, each checked against the
published vector for its algorithm. `fnv1a32` is FNV-1a 32-bit and `adler32` is Adler-32 from
RFC 1950; both read the string as its UTF-8 bytes and return the 32-bit result as an `int64` in
0 .. 4294967295, so nothing wraps and nothing goes negative.

CRC-32 is deliberately not here: `binio::crc32` already computes it with the zlib polynomial, and a
second implementation of one checksum would be two answers to one question.

```ruu
import hash;

fn main() {
  print(to_string(hash::fnv1a32("")));
  print(to_string(hash::fnv1a32("foobar")));
  print(to_string(hash::adler32("Wikipedia")));
}
```

```text
2166136261
3214735720
300286872
```

The first two are the published FNV-1a 32-bit vectors (`0x811c9dc5` and `0xbf9cf968`) and the third
is the published Adler-32 vector for `"Wikipedia"` (`0x11e60398`). With `comptime` these compose into
the everyday use - `comptime const ORDER_V1: int64 = hash::fnv1a32("order:v1:item,qty,price");` is a
format id that cannot drift from the description it is derived from.

## Bundled Ruu modules: `binio`

Binary integers in pure Ruu (`import binio;`), the same bytes on every backend. `binary::` reads
and writes big-endian words; a file format, a network frame and most of the world are little
endian, and neither side had a varint or a checksum.

Reading: `u16_le_at`, `u32_le_at`, `u64_le_at` and `varint_at` take the buffer and a byte offset
and give none when the buffer is too short, never a zero and never a panic. `u64_le_at` returns the
whole unsigned range, so the top bit does not turn into a negative number. Writing: `u16_le`,
`u32_le`, `u64_le`, `varint` (unsigned LEB128), `svarint` (zigzag then LEB128, so -1 is one byte)
and `crc32_le`. `unzigzag` turns a decoded zigzag value back into the signed one, and `crc32` is
the zlib polynomial computed bit by bit, so there is no table to get wrong.

```ruu
import binio;

fn main() {
  print(binary::hex_encode(binio::u32_le(16909060)));
  print(binary::hex_encode(binio::varint(300)));
  print(to_string(binio::crc32(binary::from_utf8("123456789"))));
}
```

```text
04030201
ac02
3421780262
```

`tests/stdruu/binary_bytes.ruu` pins the bytes literally instead of round-tripping them: 0x0102
little endian is `0201`, 300 as LEB128 is `ac02`, 624485 is `e58e26`, -300 zigzagged is `d704`, and
crc32 of "123456789" is 0xCBF43926. A backend that reads the right value from the wrong offset
fails this fixture; a round trip on its own would not catch it.

## Bundled Ruu modules: `nfc`

Unicode normalization in pure Ruu (`import nfc;`), the same bytes on all four backends.
`nfc::nfd` gives the canonical decomposition, `nfc::nfc` the canonical composition, and
`nfc::is_nfc` answers whether a text is already composed.

```ruu
import nfc;

fn main() {
  print(nfc::nfc("e" + "\u{0301}"));      // the e-acute as one code point
  print(to_string(nfc::is_nfc("e" + "\u{0301}")));   // false
  print(nfc::nfd("\u{ac00}"));            // hangul ga as two jamo
}
```

The tables are generated, never hand-maintained: `compiler/backend/gen_nfc_tables.mjs` reads
`UnicodeData.txt` and `CompositionExclusions.txt` from the UCD and writes `compiler/stdruu/nfc_data.ruu`
(the combining classes, the full recursive decomposition of every code point that has one, and the
primary composition pairs that the exclusions leave in). They are data, not code: each
256-code-point block is one string literal of digits (a digit `d` is the code point U+0100+d, so
two UTF-8 bytes each), which the backend emits as a constant in `.rodata`, and the lookup decodes
only the block it needs. The first shape was an if-chain per code point, and it cost 5.8 s of llvm
build time on every program importing `nfc`; as data that is 3.8 s, and the js build drops from
3.8 s to 2.4 s. The Hangul syllables are algorithmic
(UAX #15 section 3.12), so they are code, not table. The composition exclusions matter: U+0958
decomposes to KA + NUKTA and that pair must not compose back, which is why the generator subtracts
them rather than deriving pairs from every decomposition.

`tests/stdruu/nfc_forms.ruu` covers the cases that are easy to skip: a sequence that composes
(`e` + U+0301), one that does not (`q` + U+0301, no precomposed form exists), a Hangul jamo
sequence both ways, a singleton decomposition (U+2126 to U+03A9, and U+212B to U+00C5 and then
all the way down to A + ring), a composition blocked by an intervening mark, both spellings of
that mark order normalizing to the same bytes, and an excluded pair staying decomposed. Removing
the canonical-ordering pass turns two of those red.

## Bundled Ruu modules: `casefold`

Case-insensitive comparison and search in pure Ruu (`import casefold;`), on simple case folding,
the same answer on all four backends.

```ruu
import casefold;

fn main() {
  print(to_string(casefold::eq_ignore_case("Content-Type", "content-TYPE")));  // true
  print(to_string(casefold::contains_ignore_case("text/HTML", "html")));      // true
  print(to_string(casefold::find_ignore_case("xxABC", "abc") ?? -1));         // 2
}
```

Simple folding is `CaseFolding.txt` status C and S, generated by
`compiler/backend/gen_casefold_tables.mjs` into `compiler/stdruu/casefold_data.ruu` (1484 entries,
26 blocks, the same data shape as `nfc`: string literals of digits, a constant in `.rodata`, a
bisection over the block). Every entry maps one code point to one code point, so a folded text has
the same number of code points as the original and `find_ignore_case` returns an index that is
valid in the original text.

What simple folding does not do, stated rather than implied: the sharp s does not expand, so
`"Straße"` and `"STRASSE"` are not equal, though `"STRAẞE"` and `"straße"` are. The dotted capital
I (U+0130) has only a full and a Turkic mapping, so it folds to itself and is not equal to `"i"`.
Full folding (status F) and the Turkic mappings (status T) are out of scope for now, with the
reason in `docs/STDLIB-GAPS.md`.

`tests/stdruu/casefold_forms.ruu` covers the cases a host's `lower` gets wrong: the sharp s, final
sigma, the dotted and dotless i, the Kelvin sign and the long s, plus the index arithmetic of
search. The guard on `string::to_lower` and `string::to_upper` is a sweep hashed in Ruu and pinned
at the same numbers on all four backends, so a backend whose case tables drift goes red instead of
shipping: `tests/stdruu/case_sweep.ruu` is the fast one (every code point below U+3000 plus the
U+1F000..U+1FFFF block, 16,383 code points, 4.3 s on the interpreter including the build) and runs
every push, while `tests/stdruu/case_sweep_full.ruu` covers all 194,559 non-surrogate code points
below U+30000 and runs on demand with `RUU_STD_SLOW=1`, because a guard nobody runs because it is
slow is not a guard.

## Bundled Ruu modules: `bignum`

`import bignum;` gives arbitrary-precision integers, written in Ruu on top of `Vec<uint32>`
and `string`, with no native code and no library. Values are `bignum::Big`: a sign and
base-2^32 limbs, so an integer of any size is exact. Nothing aliases its input; every
operation returns a new value.

`bignum::from_i64(n)` and `bignum::from_decimal(s)` (a `Result`, `"-123..."` or `"123..."`)
build values; `bignum::to_decimal(&b)` and `bignum::to_string(&b)` print them in base 10, and
`bignum::to_i64(&b)` gives `Err("bignum::overflow")` when the value does not fit an int64.
`add`, `sub` and `mul` are exact, `divmod` gives a `DivMod` of `q` and `r` (truncated
division, like int64: the quotient rounds toward zero, the remainder takes the sign of the
dividend) or `Err("bignum::div_zero")`, `pow(&b, e)` takes a `uint32` exponent, and `shl`/`shr`
shift by bits (`shr` truncates toward zero). `cmp` answers -1, 0 or 1; `neg`, `abs`,
`is_zero` and `bits` round out the surface.

```ruu
import bignum;

fn main() {
  let f = bignum::pow(&bignum::from_i64(3), 40 as uint32);
  print(bignum::to_decimal(&f));
  match bignum::from_decimal("123456789012345678901234567890") {
    Ok(v) => {
      let p = bignum::mul(&v, &v);
      print(bignum::to_decimal(&p));
    }
    Err(e) => { print(core::error_code(&e)); }
  }
  match bignum::divmod(&bignum::from_i64(-7), &bignum::from_i64(2)) {
    Ok(dm) => { print(bignum::to_decimal(&dm.q) + " " + bignum::to_decimal(&dm.r)); }
    Err(e) => { print(core::error_code(&e)); }
  }
}
```

```text
12157665459056928801
15241578753238836750495351562536198787501905199875019052100
-3 -1
```

Division is binary long division, so it is O(bits^2) in the worst case: right for keys,
hashes and a few hundred digits, not a fast path for million-digit arithmetic. The module
depends only on `Vec<uint32>` and `string`, so it carries no backend condition;
`tests/bignum.test.js` runs it on the interpreter, the js backend and the llvm backend
against JavaScript BigInt, and no test covers the wasm backend.

## Bundled Ruu modules: `kit`, `kitdraw`, `kitscroll`, `kitscrolldraw`, `kitbutton`, `kittext`, `kittext_gpu`

An app UI toolkit in plain Ruu: a `Box` tree with flexbox layout (fixed, fill weight, hug) and
hit testing, a software-canvas renderer for it, a vertical scroll container with drag, fling and
clipping, a button state machine, and text metrics by injection so a tree can be measured with a
real font. `kit` itself imports nothing, so a tree lays out and hit-tests headlessly; the drawing
modules need the app's own `gfx` and `comp` next to its entry file. The full API, the layout
rules and the Android present path are in `docs/KIT.md`; `examples/kit-demo/` is the worked
example and `tests/kit*.test.js` covers each module.

## Index of the bundled Ruu modules

Every module below is one `.ruu` file in `compiler/stdruu/`. The sections above describe
`sqlite`, `arabic`, `text`, `vecs`, `fmath`, `colls`, `bignum` and the `kit` family in full;
this list is the map, so a module is findable from here.

- `android`: platform services for programs built with `ruu build android`: HTTPS GET, sound, the accelerometer and the ...
- `androidapi`: the dynamic bridge: a program names an Android class, method or field at run time and the wrapper performs the call by reflection, so an Android API with no typed module is reachable without new Java and without rebuilding classes.dex. (this file)
- `arabic`: shaping for Arabic text in pure Ruu, with no font and no native code, so it runs on every backend ...
- `asset`: the files packaged with the app, read through the wrapper's file bridge; outside the wrapper every call is `asset::no_wrapper`. (docs/ASSET.md)
- `bidi`: the paragraph direction, level pass, mirroring and default-ignorable hiding that the shapers and the kit text path share; pure Ruu with no import and no native call, so every backend builds it. (this file)
- `bignum`: arbitrary-precision integers in pure Ruu.
- `binio`: binary integers in plain Ruu: little-endian words, LEB128 varint with zigzag, and crc32. (this file)
- `calendar`: civil dates in plain Ruu: day numbers, weekday, month and year arithmetic with clamping, ISO week, format and parse. (this file)
- `canvas`: the complete HTML Canvas 2D API, written in Ruu.
- `casefold`: case-insensitive compare and search in plain Ruu, on simple case folding from CaseFolding.txt, Unicode 17.0. (this file)
- `channel`: a typed call bridge between the app and the Android wrapper.
- `collide`: 2D collision tests in plain Ruu: boxes, circles, segments, swept motion and a broad phase. (docs/GAME_COLLIDE.md)
- `colls`: Small Vec helpers, written in Ruu.
- `csv`: RFC 4180 parse and format in Ruu, quoting only where it is needed. (this file)
- `duration`: an exact number of milliseconds, with the units a program names and a text form that round-trips through parse. (this file)
- `files`: the tree operations on top of `fs::`: atomic writes, recursive walk, copy, read_lines, remove_tree. (this file)
- `fmath`: Float helpers, written in Ruu.
- `fmt`: format strings in the syntax a Java or Kotlin programmer knows (`{0}`, `{1:04d}`, `{2:.2f}`), with a typed argument list instead of varargs. (this file)
- `font`: a real TrueType face drawn on a canvas: load, measure, wrap, draw, with the bitmap font as the named fallback. (this file)
- `fontdraw`: shaped Arabic text rasterized once and drawn from a cache, so a label that repeats pays the shaping on the first frame only. (this file)
- `fontmetrics`: measure a line over a `ttf::Font`: width, wrap, ascent, descent, line height, in pixels or 1/256 px. (docs/FONTMETRICS.md)
- `frame`: the frame loop for Android GPU apps over the `ruu_gfx_*` seam: the surface wait, dt, and surface recreation. (this file)
- `gamepad`: read game controllers through the browser's Gamepad API, on top of `js`. (docs/GAME_WEBHOST.md)
- `gl`: WebGL from Ruu. The raw layer is the gl_* functions (one per WebGL call, handles are int32, 0 is "none"); on ... (docs/GL.md)
- `gl2d`: a 2D sprite library on top of gl. (docs/GL.md)
- `gl3d`: a small 3D scene library on top of gl: meshes (cube, sphere, plane, cylinder, or your own), a camera ... (docs/GL.md)
- `glmath`: the small maths the gl libraries need, written in Ruu (the language has no sin or cos of its own). (docs/GL.md)
- `glyphatlas`: shaped text drawn from a cached layout and per-glyph bitmaps, so any string draws at blit cost once its glyphs are baked. (this file)
- `gsub`: GSUB/GDEF binary parsing and lookup enumeration read straight from the font bytes, with no fontTools, for the shaper. (this file)
- `heap`: a priority queue (binary heap) in plain Ruu: O(log n) push and pop, ties drained in push order, O(n log k) top_k. (this file)
- `http`: an HTTP/1.x reply you can read over a socket: `httpmsg` plus the transport, one import. (this file)
- `httpmsg`: the same reply read from bytes: status, reason, headers in wire order, the body as bytes, chunked decoded, no socket in it, so wasm builds it. (this file)
- `itemize`: which font draws which character, one character at a time over a display-order string; `bidi` decides the order, this decides the font. (this file)
- `jsonq`: reading a JSON document: a typed field with a default, a dotted path, and a `require_*` that names the path and the kind it found. (this file)
- `iter`: Lazy iterators, written in Ruu.
- `js`: call ANY JavaScript library from Ruu (browser build, `--backend=js --target=html`). (docs/SITE.md)
- `kit`: app UI in Ruu — flexbox layout, then widgets on top of canvas + text:: + touch. (docs/KIT.md)
- `kitbutton`: buttons as tagged kit::Boxes plus a touch state machine. (docs/KIT.md)
- `kitdraw`: draws a kit layout tree onto the software canvas of the app's `gfx` module (the same Canvas the Android ... (docs/KIT.md)
- `kitfaces`: the faces an app ships, asked for explicitly, so `kit` imports no font module of its own and an app that draws with the phone's faces carries no font bytes. (docs/KIT.md)
- `kitfont`: real outline text for kit, shared by every app that supplies `font_plex`, `font_data`, `ttf`, `shape` and `paths` beside its entry file. (docs/KIT.md)
- `kitscroll`: a vertical scroll container over a kit::Box subtree. (docs/KIT.md)
- `kitscrolldraw`: draws a kitscroll content tree on the software canvas, clipped to the viewport. (docs/KIT.md)
- `kittext`: text metrics and text runs for kit, by dependency injection. (docs/KIT.md)
- `kittext_gpu`: Android-side adapter that plugs the real text stack into kit. (docs/KIT.md)
- `map`: `Map<K, V>` generic over both halves: open addressing with a 3/4 load factor, double-and-rehash, any key type with its own equality and hash. (this file)
- `set`: `Set<T>` generic over its element: the same open-addressed table as `map` with no value half. (this file)
- `nfc`: Unicode normalization in plain Ruu: NFD, NFC and is_nfc, generated from the Unicode 17.0 tables. (this file)
- `particles`: a deterministic 2D particle system in plain Ruu. (docs/GAME_PARTICLES.md)
- `paths`: outlines as fixed-point data, and the rasteriser that fills and strokes them. (this file)
- `physics`: a full 2D rigid-body engine in plain Ruu: circles, boxes and convex polygons, a sweep-and-prune broadphase, contact manifolds, a sequential-impulse solver with friction, warm starting and restitution, distance/revolute/prismatic/weld joints with limits and motors, CCD, sleeping and a fixed timestep. (docs/GAME_PHYSICS.md)
- `reactive`: signals and effects with automatic dependency tracking, written in Ruu. (docs/SITE.md)
- `regex`: regular expressions over UTF-8 text, on the vendored PCRE2. (this file)
- `router`: a screen stack for a single-activity Ruu app: the app stays one activity, the screens are drawn by Ruu, and the stack decides which one is on top. (this file)
- `scene`: a 2D scene graph in plain Ruu. (docs/GAME_SCENE.md)
- `screen`: the drawable area of the app as values a program reads instead of infers: `area()` and `insets()`, in pixels. (this file)
- `sdl`: window and video through the vendored SDL3. (this file)
- `shape`: Arabic shaping, combining marks and bidi layout on top of `ttf`. (this file)
- `shapedraw`: draw shaped text onto a `gfx` canvas: the layout from `shape` plus the CPU glyph fill, which needs `gfx` and `paths`. (this file)
- `sound`: real sound-file playback (wav/ogg/mp3 and anything else the platform decodes) for programs built with `ruu ... (docs/GAME_WEBHOST.md)
- `sprite`: batched sprite drawing on the `gpu` module: quads with the same texture and tint go out in one draw call. (this file)
- `sqlite`: a small SQL database in one file, or in memory.
- `stream`: a reader that walks a file a chunk at a time, so a file bigger than memory still reads line by line. (this file)
- `sysfont`: the device's own fallback faces: nothing is bundled, and a system face is read by prefix so an 18 MB CJK font costs what is parsed. (this file)
- `text`: Small text helpers, written in Ruu on top of the string natives.
- `touch`: pointer gestures on Android, written in Ruu on top of `channel`.
- `ttf`: a minimal TrueType reader in pure Ruu: the sfnt directory, a format-4 or format-12 cmap, metrics, glyf outlines with composites resolved, and post 2.0 names. (this file)
- `ttfpath`: glyph outlines as a `paths::Path`, for TrueType (`glyf`) and CFF (charstring) faces. (this file)
- `tween`: easing functions and value tweens in plain Ruu. (docs/GAME_TWEEN.md)
- `tz`: zone-aware time from a table the build generates, so every backend answers the same, and `tzdata_version()` says which rules a build carries. (this file)
- `ui`: the site framework, written in Ruu. (docs/SITE.md)
- `unicode`: grapheme clusters in plain Ruu, generated from the Unicode 17.0 break tables. (this file)
- `vecs`: Generic helpers over a borrowed Vec, written in Ruu.
- `web`: the browser, from Ruu. (docs/WEB.md)
- `webaudio`: simple sound from Ruu through the browser's Web Audio API, on top of `js`. (docs/GAME_WEBHOST.md)
- `zip`: gzip, zlib, raw deflate and zip archives, over the vendored miniz. (this file)

## How the modules are wired

Three pieces, all on the compiler side, all present in this tree:

1. **Interpreter dispatch.** `compiler/interpreter/interpreter.js` merges the crypto natives
   with `STD_IMPL` from `std/registry.js` into one table and resolves any `a::b` path against
   it. A module that fails to load is reported as a problem, never thrown, so a checkout
   without `std/` still runs the crypto natives.
2. **Checker signatures.** `compiler/semantic/stdlib.js` merges `STD_TYPES` from
   `std/signatures.js` over the built-in crypto table, and instantiates the generic types the
   signatures name (`Result<int64>`, `Vec<string>`) so the checker can match on them. This is
   what makes `match string::parse_int(s) { Ok(n) => ... }` resolve.
3. **Prelude.** `compiler/semantic/prelude.js` reads `PRELUDE` from `std/prelude.js`, parses it
   and prepends it to the program, so `Result`, `StdError`, `JsonValue`, `JsonArray`,
   `JsonObject`, `Map`, `StrMap` and `StrSet` exist without an import. A program that declares one of
   those names itself keeps its own declaration.

Adding a function to an existing module is a change in two files: the implementation in
`std/<module>.js` and its signature in `std/signatures.js`. `tests/stdlib_registry.test.js`
fails if the two disagree, and `tests/stdlib_ruu.test.js` runs Ruu source that calls the
library, so a signature that the checker cannot use is caught there.

## Bundled Ruu modules: `tz`

Zone-aware time (`import tz;`): what the clock on a wall in a named zone reads at an instant, and
which instant a local time means. The `### time` section above says there is no local-time zone
handling, and that was true until this module: a zone needs a database that changes several times a
year, and reading the host's means the same instant formats to two different wall clocks on two
devices with nothing failing. So the rules are data this repository owns.
`tools/tzgen.py` reads the IANA TZif files and writes `compiler/stdruu/tz_table.ruu`, and `tz` is a
binary search over that table in Ruu, so js, llvm, wasm and the interpreter compute the same offset.

`offset_at`, `abbreviation_at`, `local_seconds`, `to_utc`, `to_utc_with`, `format_iso`, `has_zone`,
`zones`, and `tzdata_version`, which prints the rules a build is using. A local time that does not
exist is refused as `tz::gap`, never shifted forward into a time that never happened. A local time
that happens twice resolves to the earlier occurrence, and `to_utc_with(zone, local, preferred_offset)`
reaches the later one when the caller names the offset it means.

```ruu
import tz;

fn main() {
  print(tz::tzdata_version());
  let when: int64 = 1782907200;
  match tz::format_iso("Africa/Cairo", when) { Ok(s) => { print(s) } Err(e) => { print(e.code) } }
  match tz::format_iso("Asia/Kolkata", when) { Ok(s) => { print(s) } Err(e) => { print(e.code) } }
  match tz::to_utc("Africa/Cairo", 1776990600) { Ok(v) => { print(to_string(v)) } Err(e) => { print(e.code) } }
}
```

```text
2026f
2026-07-01T15:00:00+03:00
2026-07-01T17:30:00+05:30
tz::gap
```

The zone set is five: UTC, Africa/Cairo, Europe/London, America/New_York and Asia/Kolkata. Cairo is
there because Egypt moves its clocks at local midnight, so a whole hour of local times does not exist
on the spring date; Kolkata is there for its +05:30 offset, which no hours-based arithmetic gets
right. A zone whose rules change after a build keeps the old rules until the table is regenerated,
which is the same trade as vendoring PCRE2 or miniz, and `tz::tzdata_version` is how an old build says
so. `tests/tz_zone_time.test.js` pins a fixed instant in five zones, the gap, both occurrences of the
repeated hour, and compares the committed table byte for byte with a fresh run of the generator.

## Bundled Ruu modules: `asset`

The files the build packaged into the app (`import asset;`): the `assets/` directory the Android
build writes into the APK. Android gives those files to Java and to nobody else, so every call is a
request to the wrapper's file bridge, which writes the bytes into the app directory as a temp file
and answers with its name and length; this module reads that file, deletes it and returns the bytes.
Outside the wrapper - the interpreter, js, wasm, a host `llvm` build - every call answers
`asset::no_wrapper`, and the module reads `GFX_DIR` through `os::env` to know which case it is in, so
a program that uses it needs `--cap=env`.

`read(name) -> Result<bytes>`, `read_range(name, offset, length) -> Result<bytes>` (`length` below
zero means to the end, `read` is `read_range(name, 0, -1)`), `exists(name) -> bool` (a real one-byte
read, so present and readable), `size(name) -> Result<int64>`, and `left_behind_count()` /
`left_behind_path()` for the temp files a process read and could not delete. A zero length returns
an empty `bytes` without calling the wrapper, which is the one call that answers the same
everywhere:

```ruu
import asset;

fn main() {
  match asset::read_range("anything.bin", 0, 0) {
    Ok(b) => { print("ok " + to_string(binary::len(b)) + " bytes"); }
    Err(e) => { print(e.code); }
  }
  match asset::read_range("anything.bin", -1, 4) {
    Ok(b) => { print("ok"); }
    Err(e) => { print(e.code + ": " + e.message); }
  }
}
```

```text
ok 0 bytes
asset::bad_range: offset -1 is negative
```

The failure codes are `asset::no_wrapper`, `not_found`, `too_large` (one reply carries 64 MiB; use
`read_range`), `short`, `bad_name` (a leading `/` or a `..`), `bad_range`, `bad_reply` and `io`.
There is no write, no listing and no delete: the assets are read-only by construction.
`tests/android_asset.test.js` drives the module against a stand-in that speaks the same contract as
the Java side. `docs/ASSET.md` is the full page.

## Bundled Ruu modules: `fontmetrics`

Measuring a line of text over a face (`import fontmetrics;`): how wide it is, where it breaks, and
the vertical numbers a line box needs. It is the measuring half of `font::` split out so a
layout-only module can measure without importing `gfx` for a canvas - `font` and `kittext` both
measure through it, so there is one answer to "how wide is this string".

`FP` (256), `px_to_fp(px)`, `fp_to_px(v)` (truncating), `measure_ltr_px(f, s, px)`,
`measure_rtl_px`, `measure_ltr_fp`, `measure_rtl_fp`, `wrap_ltr_px(f, s, px, max_w)`,
`wrap_ltr_fp(f, s, px, max_w_fp)`, `wrap_rtl_px(f, s, px, max_w)`, `line_h(f, px)`, `ascent(f, px)`,
`descent(f, px)` and `cap(f, px)`. The unit is in the name: `*_px` answers pixels, `*_fp` answers
1/256 px. `f` is a `&ttf::Font`, which `font::load`, `font::from_bytes` or `font::from_asset` gives
you; no function here fails, because a loaded face has these numbers.

```ruu
import fontmetrics;

fn main() {
  print(to_string(fontmetrics::FP));
  print(to_string(fontmetrics::px_to_fp(12)));
  print(to_string(fontmetrics::fp_to_px(3000)));
  print(to_string(fontmetrics::fp_to_px(fontmetrics::px_to_fp(17))));
}
```

```text
256
3072
11
17
```

`px_to_fp` then `fp_to_px` gives the pixel back exactly; `fp_to_px(3000)` is 11 because the division
truncates. Wrapping in fixed point exists for left-to-right lines only. There is no drawing and no
font loading here. `tests/one_text_path.test.js` pins the arrangement: `font` measures through
`fontmetrics` and not around it, `kittext` does the same, and the fixed-point constant is declared
once per module that needs it. `docs/FONTMETRICS.md` is the full page.

## Bundled Ruu modules: `font`

Drawing a real face (`import font;`): a TrueType face parsed by `ttf`, shaped by `shape`, drawn by
`shapedraw`, measured and wrapped in pixels. `gfx::draw_text` is a 5x7 bitmap font - one weight, no
antialiasing, integer scaling - and it is still what this module falls back to when no face parsed,
but it is not what an app should draw with.

`font` imports `gfx`, so a program that uses it needs the gfx module on its module roots (a project
lists `engine/gpu` under `modules` in `ruu.json`) and draws on a backend that provides it: drawing
reaches `gfx`'s `extern "C"` entry points, so the interpreter stops there and the llvm build is
where a canvas is real. `ttf`, `shape` and `fontmetrics` need nothing beyond the standard library.

The two weights are `REGULAR` and `BOLD`. A `Font` holds a regular face and, optionally, a bold one;
`BOLD` draws with the bold face when one was loaded and the regular face when it was not, so
`has_bold(f)` is how a caller that cares finds out instead of guessing.

Construction is six calls. `empty()` is a face that draws nothing, so every call falls back.
`from_bytes(data)` and `from_bytes_pair(reg, bold)` parse bytes the caller already has, `load(path)`
reads a font file, and `from_asset(name)` / `from_asset_pair(reg, bold)` read the app's own
`assets/` through the wrapper's file bridge. `from_asset` does **not** fall back to the filesystem: a
function that tried the asset service and then the filesystem would fail differently depending on
where it runs, so there are two functions and no guessing - on a host without the wrapper it answers
`asset::no_wrapper`. Bytes that are not a TrueType face are `font::parse` ("these bytes are not a
TrueType face"), and a path that cannot be read is `font::io`.

`loaded(f)` and `has_bold(f)` answer the state; `face(f, weight)` hands back the `ttf::Font` a
weight draws with, which is a copy and owns neither the font nor its buffers. The vertical numbers
are `line_h(f, px)`, `ascent(f, px)`, `descent(f, px)` and `cap(f, px)`; with no face loaded they are
the bitmap font's own - 7 scale, 7 scale, 0 and 5 scale, for the scale nearest the size - so a
program without a face still spaces lines and aligns chrome text.

`measure(f, s, px, weight)` is the drawing measurement: it rounds to nearest, so it agrees with the
ink and with where `draw` puts the next thing. A layout width rounds up instead so a box can never be
narrower than its text, and that is `kittext::measure`; the two differ by a pixel whenever the shaped
width has a half pixel in it, and `tests/width_rounding.test.js` holds both to it.
`measure_right(f, s, px, weight)` is the width `draw_right` places, which is not the same number when
the line is not symmetric. `wrap(f, s, px, max_w, weight)` breaks on spaces into lines that each
measure at most `max_w`, and `wrap_right(f, s, px, max_w)` does it for a line drawn from the right.

Drawing takes a canvas and a baseline: `draw(c, f, s, x, y_base, px, weight, color)` puts the left
edge at `x`, `draw_right` puts the right edge at `x_right`, `draw_center` centres on `cx`, and
`draw_paragraph(c, f, s, x, y_base, max_w, px, line_h, weight, color)` wraps and draws each line
`line_h` lower, using the same measurement for both so a line never overflows the width.

The kit, the glyph atlas and the cached-run module each carry their own `ttf::Font` - a fallback
chain, one face per atlas - and need the same drawing without a `font::Font` wrapper. Those are
`measure_face`, `measure_face_right`, `wrap_face`, `draw_face`, `draw_face_right` and
`draw_paragraph_face`, and their fixed-point twins `measure_face_fp`, `measure_face_right_fp`,
`wrap_face_fp`, `draw_face_fp` and `draw_face_right_fp`, which take and place origins in 1/256 px.
They are the only place in the language where a pixel becomes fixed point for text: every module that
draws a glyph goes through one of them, so "which unit is this coordinate" has one answer.

This is the whole surface in one program, run on this tree with a subset face that ships with it:

```ruu
import font;

fn main() {
  let face = match font::load("examples/kit-demo/amiri_subset.ttf") {
    Ok(f) => { f }
    Err(e) => { print(e.code + ": " + e.message); return; }
  };
  print("loaded " + to_string(font::loaded(&face)));
  print("bold " + to_string(font::has_bold(&face)));
  print("measure " + to_string(font::measure(&face, "Hello", 24, font::REGULAR)));
  print("ascent " + to_string(font::ascent(&face, 24)));
  print("descent " + to_string(font::descent(&face, 24)));
  print("line_h " + to_string(font::line_h(&face, 24)));
  let lines = font::wrap(&face, "the quick brown fox jumps", 16, 60, font::REGULAR);
  print("lines " + to_string(lines.len() as int64));
}
```

```text
loaded true
bold false
measure 50
ascent 27
descent 15
line_h 42
lines 4
```

The drawing calls are shown as a check rather than a run, because a canvas is memory until a backend
with `gfx`'s externs writes it:

```ruu check
import font;
import gfx;

fn main() {
  let face = match font::load("examples/kit-demo/amiri_subset.ttf") {
    Ok(f) => { f }
    Err(e) => { print(e.code); return; }
  };
  var c = gfx::new_canvas(240, 120);
  gfx::clear(c, gfx::rgba(20, 24, 32, 255));
  let ink = gfx::rgba(240, 240, 240, 255);
  font::draw(&mut c, &face, "Hello", 8, 32, 24, font::REGULAR, ink);
  font::draw_center(&mut c, &face, "Hello", 120, 72, 24, font::REGULAR, ink);
  font::draw_paragraph(&mut c, &face, "wrapped over the width", 8, 104, 200, 16, font::line_h(&face, 16), font::REGULAR, ink);
}
```

`tests/font.test.js` pins the parse and the fallback, `tests/font_asset.test.js` the asset path over
the same stand-in `asset` uses, `tests/font_copies.test.js` that a copied `Font` keeps working, and
`tests/one_text_path.test.js` that this module measures through `fontmetrics` and not around it.

## Bundled Ruu modules: `paths`

Outlines as data, and the rasteriser that fills and strokes them (`import paths;`). A `Path` is a
list of subpaths of vertices in fixed point - 1/256 px - so the geometry is exact integers and the
same on every backend; the calls take and return `float64` pixels, and `i2f(v)` reads a stored
coordinate back as pixels.

Building one: `new()`, `move_to(p, x, y)` starts a subpath, `line_to(p, x, y)` adds a vertex
(starting a subpath if there is no current point), `quad_to(p, cx, cy, x, y)` flattens a quadratic
curve to 16 segments and `cubic_to(p, c1x, c1y, c2x, c2y, x, y)` a cubic to 24, both a fixed count
so the shape does not depend on the size, and `close(p)` marks the current subpath closed. A subpath
that is never closed keeps its explicit segments only: the scan does not add the closing edge, and
neither does `stroke`. The `Path` struct's fields are public (`xs`, `ys`, `start`, `closed`, `cx`,
`cy`, `open`), which is how `ttfpath` builds a glyph outline without a second representation.

Filling: `fill(c, p, color)` is even-odd and `fill_nonzero(c, p, color)` is the nonzero winding rule
that a TrueType glyph outline expects, where overlapping contours add. Both are 4x4 supersampled per
pixel, so a pixel's cover is a count out of 16 scaled to 0-255: 255 fully inside, 127 on an edge.
An opaque colour takes the rectangle fast path and anything translucent is blended.

`coverage_nonzero(p, out, mw, mh)` runs the same scan with its plot calls redirected into a mask:
cell `(i, j)` of `out` receives the cover the fill would have plotted at pixel `(i, j)` of a surface
whose origin is the path's own. Nothing is drawn, so a caller that rasterises a glyph once and
replays the mask every frame draws the same pixels by construction rather than by a second
implementation of the scan. This is the one fill that runs without a canvas:

```ruu
import paths;

fn main() {
  var p = paths::new();
  paths::move_to(&mut p, 0.0, 0.0);
  paths::line_to(&mut p, 4.0, 0.0);
  paths::line_to(&mut p, 4.0, 4.0);
  paths::close(&mut p);

  var mask: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while i < 16 { mask.push(0); i += 1; }
  paths::coverage_nonzero(&p, &mut mask, 4, 4);
  print("corner " + to_string(mask[0]));
  print("inside " + to_string(mask[3]));
  print("edge " + to_string(mask[5]));
  print("i2f " + to_string(paths::i2f(384)));
  print("aet " + to_string(paths::fill_aet_enabled()));
  print("leaks " + to_string(paths::cover_leaks()));
}
```

```text
corner 127
inside 255
edge 127
i2f 1.5
aet true
leaks 0
```

`stroke(c, p, width, color)` outlines the path: each segment becomes a quad `width` wide with a
triangle at every join, and a width whose half is zero or less draws nothing. `fill`, `fill_nonzero`
and `stroke` all need a canvas, so the check below is where they are shown:

```ruu check
import gfx;
import paths;

fn main() {
  var c = gfx::new_canvas(64, 64);
  gfx::clear(c, gfx::rgba(0, 0, 0, 255));
  var p = paths::new();
  paths::move_to(&mut p, 8.0, 8.0);
  paths::line_to(&mut p, 56.0, 8.0);
  paths::line_to(&mut p, 32.0, 56.0);
  paths::close(&mut p);
  paths::fill(&mut c, &p, gfx::rgba(255, 128, 0, 255));
  paths::stroke(&mut c, &p, 2.0, gfx::rgba(255, 255, 255, 255));
}
```

Two switches are for tests, not for programs. `set_fill_aet(false)` runs the full scan instead of the
active-edge-table one, so a test can diff the two on the same shape and prove the fast path changed
no pixel (`fill_aet_enabled()` reads it back). `set_cover_check(true)` makes every fill scan the cover
row it used and count what it left dirty, and `cover_leaks()` reports the count: "every row flushes,
so every touched column is zeroed" is a claim about an exit path that a pixel test cannot see, so it
is asserted rather than inferred. Both are off in the default state a program gets, and the cover
check costs a scan per fill.

`tests/cover_reuse.test.js` pins the reused cover row and `tests/glyphatlas_gate.test.js` the mask
that replays it; `tests/ttf_cff.test.js` drives `glyph_path` through this module for a CFF outline.

