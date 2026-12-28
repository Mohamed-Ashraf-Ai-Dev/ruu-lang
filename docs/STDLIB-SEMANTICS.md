# Std semantics a program can rely on

The sentences on this page are the ones a program's behaviour depends on and that are not obvious from
a signature. Each is written so that a reader could implement it from the sentence, and each was
checked by running it on the interpreter, the `js` backend, the `llvm` backend and `wasm`.

## `binary::`

- `len(b)` is the number of bytes.
- `get(b, i)` returns `Result<uint8>`; an index at or past the length is an `Err` (see
  `docs/ERROR-CODES.md` for the code).
- `slice(b, start, end)` takes an **exclusive** `end`: `slice(from_utf8("abcdef"), 1, 4)` is the three
  bytes `bcd` (`626364` in hex). An `end` past the length is `Err(std::out_of_range)`.
- `concat(a, b)` returns the bytes, not a `Result`. `repeat(b, n)` takes a `uint32` count and returns
  the bytes.
- `xor(a, b)` returns `Result<bytes>` and requires equal lengths; unequal lengths are
  `Err(binary::length)`. `xor(b, b)` is all zero bytes.
- `compare(a, b)` is `-1`, `0` or `1`, comparing bytes left to right.
- `hex_encode` writes lowercase hex with no prefix; `hex_decode` returns `Result<bytes>` and rejects a
  non-hex character with `Err(binary::bad_hex)`.
- `base64_encode` uses the standard alphabet with `=` padding; `base64_decode` returns
  `Result<bytes>` and rejects a malformed input with `Err(binary::bad_base64)`.
- `u32_be(n)` / `u64_be(n)` produce 4 / 8 bytes, most significant first; `u32_from_be` / `u64_from_be`
  return `Result<int64>` and read the same order.

## `collections::`

- A `map` and an `smap` are ordered by key, ascending by the key's own order (code points for a string
  key). `map_keys`, `map_values` and `map_pairs` all walk that order, and `map_remove` leaves it.
- `map_pairs` is a `Vec` of `(key, value)` tuples, so it prints as `[(a, 1), (b, 2)]`.
- A `set` is ordered the same way, so `set_items` prints as `[a, b]`, not in insertion order.
- `map_set`, `smap_set`, `set_add` and the set operations (`set_union`, `set_intersect`,
  `set_difference`) return a **new** value; the argument is unchanged.

## `json::`

- `stringify` keeps the order the keys were parsed in: parsing `{"b": 1, "a": 2}` and stringifying it
  gives `{"b":1,"a":2}`, not a sorted object. `object_keys` walks the same order.
- `get` on a missing key is `none`. `as_int`, `as_string`, `as_bool` and `as_float` on a value of the
  wrong type are `Err(json::wrong_type)`.
- `parse` returns `Result<JsonValue>`; a malformed document is `Err(json::bad_value)`.

## `fs::`

- Paths are confined to a root that is resolved at RUN time: the process's working directory for a
  built artifact, or `--fs-root` when one was given (see `docs/BACKENDS.md`).
- A path that resolves outside that root is `Err(fs::outside_root)`. On a default root, `entry_kind("/")`
  is exactly that: `/` is outside the root, so the answer is `outside_root` rather than `dir`.
- `list_dir` returns names in ascending order, not in the order the filesystem hands them back.
- `join` joins with the platform's separator; `dirname` and `basename` follow the same rules as the
  paths they are given (a trailing separator is part of the directory name, not the base name).

## `time::`

- An instant is milliseconds since the Unix epoch, UTC. There is no local-time conversion anywhere in
  `time::`: every formatter prints UTC.
- `format_iso` is `YYYY-MM-DDTHH:MM:SS.mmmZ`; `format_date` is `YYYY-MM-DD`; `format_time` is
  `HH:MM:SS`; `weekday` is the full English name (`Tuesday`); `format_month_name` is the three-letter
  English name (`Nov`).
- `parse_iso` accepts an ISO instant with a `Z` suffix and returns `Result<int64>` in milliseconds.
- `days_between(a, b)` is `a - b` in whole days, with the sign kept: `days_between(0, 86400000)` is `-1`, not `1`. `diff_millis(a, b)` is `a - b` in milliseconds.
- `json::object_len`, `json::object_keys` and `json::array_len` return `Result`, so printing one shows `Result::Ok(2)` and `Result::Ok([b, a])` rather than a bare value.

## `io::`

- `read_line` returns `Result<string>` and strips the trailing newline. At end of input it is
  `Err(io::eof)`; an empty line is `Ok("")`, which is a different answer.
