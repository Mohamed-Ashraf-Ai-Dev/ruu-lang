# What `print` and `to_string` write

Every backend prints a value the same way; the rules below are the ones
`compiler/interpreter/interpreter.js` and `compiler/backend/runtime.js` implement in `show()`, and the
C runtime in `compiler/backend/llvm.js` follows the same table. This page exists because a program's
output is part of its behaviour, and until now the only way to learn these shapes was to print one.

| value | written as | example |
| --- | --- | --- |
| integer (`int8`..`int128`, `uint8`..`uint128`) | decimal digits, no suffix, no separator | `42`, `-7` |
| `float64` / `float32`, whole value below 1e21 | digits with one decimal place | `3.0`, `100000000000000000000.0` |
| `float64` / `float32`, whole value at or above 1e21 | exponent form, because the fixed form stops there | `1e+21` |
| `float64` / `float32`, other | the shortest text that reads back to the same value | `0.30000000000000004`, `1e-7` |
| `float64` not finite | `NaN`, `Infinity`, `-Infinity` | `NaN` |
| `bool` | `true` / `false` | `true` |
| `string` | the string itself, no quotes and no escaping | `hé😀` |
| `bytes` | lowercase hex, two digits per byte, no prefix or marker | `68c3a9` |
| `decimal` / `money` | the stored digits with a point at the stored scale, trailing zeros kept | `1.005`, `2.50` |
| `secret` / `shield` value | `<secret>` | `<secret>` |
| none | `none` | `none` |
| unit `()` | `()` | `()` |
| fixed array, `Vec<T>` | `[` items `,`-separated `]` | `[1, 2, 3]`, `[]` |
| struct | `Name { field: value, field: value }` | `P { x: 1, y: 2 }` |
| enum variant with no payload | `Enum::Variant` | `E::A` |
| enum variant with payload | `Enum::Variant(v1, v2)` | `E::B(7)` |
| `Result` | the same enum rule | `Result::Ok(5)`, `Result::Err(StdError { .. })` |
| tuple | `(` items `,`-separated `)` | `(1, two, true)` |

Nesting follows from the table: a `Vec<P>` of two points prints `[P { x: 1, y: 2 }, P { x: 3, y: 4 }]`,
a tuple of arrays prints `([1, 2], [3])`, and a `Vec<Vec<int64>>` prints `[[1], [2, 3]]`.

Three shapes are worth knowing because they surprise people, and each is a row rather than a rule
anyone should rely on:

- **An empty struct prints `Name {  }`** - two spaces, because the field list is empty and the
  separators are fixed around it. It is inconsistent with `[]` and `()` and should be `Name { }`.
- **`bytes` and a hex string are indistinguishable in output.** `to_string(crypto::from_hex("ab"))`
  and `to_string("ab")` are both `ab`. Nothing marks a byte string, so a program that prints both
  cannot be read back.
- **A `Result` prints as `Result::Ok(5)`.** Correct by the enum rule, and surprising the first time:
  a program that prints a `Result` is printing a constructor, not a value.

The `float` rule is the one that makes a float visible as a float: `3.0` is a float and `3` is an
integer, and no other value differs between the two types in print.
