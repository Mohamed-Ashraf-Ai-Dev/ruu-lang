# Ruu language reference

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

This is the reference for Ruu as `compiler/` implements it in this tree, not for a language
that is planned. Every program below was run with `ruu run` and the text printed under it is
the output that program really produced. A block labelled `ruu-fail` is a program the compiler
or the runtime refuses; the text under it is the real diagnostic, with the file path removed
because it depends on where the file lives. Where a compiled backend refuses a program that the
interpreter runs, the note beside the block quotes the exact refusal.
`tests/reference.test.js` re-runs every block on
every test run, through the interpreter and through the `js` backend, so a block that stops
matching its output breaks the build.

A quoted diagnostic is a fact about the compiler in the tree this page ships with: the build id
`ruu --version` prints names it, and a different build may word the same refusal differently. The
code (`E0701`, `E0213`) is the part that stays the same, which is why the text beside a rule names
the code as well as quoting the message.

Where this reference disagrees with `docs/GRAMMAR.md`, `docs/TYPES.md`, `docs/BACKENDS.md` or
`docs/STDLIB.md`, the last section says which document is wrong and why. Those four were read
first and are followed everywhere they are right.

A program is a list of items: functions, structs, enums, traits, impl blocks, modules,
imports, constants and type aliases, in any order. Execution starts at `fn main()`. Every item
may be marked `pub`; that only matters for a module another file imports.

## 1. Lexical structure and comments

Ruu source is UTF-8. Whitespace separates tokens and is otherwise ignored. `//` starts a
comment that ends at the end of the line, and `/* ... */` is a block comment that nests, so
`/* a /* b */ c */` is one comment and the `c` is still inside it. An unterminated block
comment is a lexer error.

```ruu
// A line comment. Everything after // on this line is ignored.
/* A block comment.
   /* It nests, so this inner close does not end it. */
   Still inside the comment. */

fn main() {
  let n = 7;                      // ints are decimal, and _ separates digits
  print(to_string(1_000_000));
  print(to_string(0xff));         // hexadecimal
  print(to_string(0b1011));       // binary
  print("tab\there");             // \n \r \t \0 \\ \" \' and \u{...}
  print("quote \"q\", brace \u{41}");
  print("n is {n}");              // {expr} inserts a value
  print("{{n}} is how you write a brace");
}
```

```text
1000000
255
11
tab	here
quote "q", brace A
n is 7
{n} is how you write a brace
```

Numbers: `123`, `1_000`, `0xff`, `0b1011` are integers and are kept as arbitrary-precision
values until they are given a type. A number with a `.` followed by a digit, or with an
exponent (`1e9`, `2.5E-3`), is a float. A number followed by `d` (`19.99d`, `3d`) is a decimal
and never passes through a float. `1..5` is a range, not a float, because a `.` only starts a
fraction when a digit follows it.

Strings are double quoted. The escapes are `\n`, `\r`, `\t`, `\0`, `\\`, `\"`, `\'`, `\{`,
`\}`, and `\u{...}` with 1 to 6 hex digits naming a Unicode scalar value. A string may contain
`{expr}` holes; the expression is parsed as ordinary Ruu and its value is printed with the
same rules as `to_string`. Write `{{` and `}}` for literal braces. Interpolation is a lexer and
parser feature: the value is inserted at run time, and the hole is an expression, so
`"sum {1 + 2}"` and `"name {string::to_upper(s)}"` both work.

Reserved words: `let var const fn return if else while for in loop break continue match struct
enum trait impl module import pub true false none async await unsafe shield seal rule require
ensure invariant assert verify atomic old move ref mut as where type dyn`. An identifier is a
letter or `_` followed by letters, digits and `_`.

Operators, loosest to tightest: assignment (`= += -= *= /= %= <<= >>=`), range (`.. ..=`),
`??`, `||`, `&&`, equality (`== !=`), comparison (`< > <= >=`), `|`, `^`, `&`, shifts (`<< >>`),
`+ -`, `* / %`, `as`, unary (`- ! ~ *` and `&`), then calls, indexing, `.field`, `?.field`,
`?.method(...)` and `?`. Parentheses group. `as` casts; it is the only conversion between
numeric types.

`<<` discards the bits shifted out, like C: `int8` 127 `<<` 1 is -2. Only a shift count at or past
the width of the type traps (`shift by 8 is out of range for int8`).

## 2. Types

The primitive types are the signed integers `int8 int16 int32 int64 int128`, the unsigned
integers `uint8 uint16 uint32 uint64 uint128`, `float32 float64`, `decimal`, `money`, `bool`,
`string`, `bytes`, `secret`, `timestamp`, `secure_id`, `proof` and `verified`.

A `timestamp` is a point in time held as UTC milliseconds since 1970-01-01 in an `int64`. The
only way to make one is `n as timestamp` from an `int64`, and the only way back is `t as int64`;
no range check is made on the way in, and the `time::` functions that format or compare
instants take the `int64` form. Two timestamps compare with `==`, `!=`, `<`, `<=`, `>` and `>=`,
and `to_string` of one prints the millisecond count. There is no arithmetic on a timestamp:
convert, compute on the `int64`, convert back. It works the same on the interpreter, `js`,
`llvm` and `wasm`, alone and inside a struct, tuple, enum, optional or `Vec`.

```ruu
fn main() {
  let base: int64 = 1700000000000;
  let a = base as timestamp;
  let b = (base + 86400000) as timestamp;
  print(to_string(a < b));
  print(to_string((b as int64) - (a as int64)));
  print(time::format_iso(b as int64));
}
```

```text
true
86400000
2023-11-15T22:13:20.000Z
```

A `secure_id` is 128 random bits from the operating system's CSPRNG, made by `crypto::secure_id()`.
`crypto::secure_id_parse(text)` gives `?secure_id`: `none` unless `text` is exactly 32 lowercase hex
characters. `to_string` of one prints those 32 characters, and two compare with `==` and `!=`.
There is no ordering and no cast, so a `secure_id` is not a string or an integer. It is a
name for a thing, not a secret: it prints, so do not use it as a key or a token. It works the
same on the interpreter, `js`, `llvm` and `wasm`, alone and inside a struct, tuple, enum,
optional or `Vec`.

```ruu
fn main() {
  let a = crypto::secure_id();
  let b = crypto::secure_id();
  print(to_string(len(to_string(a))));
  print(to_string(a == b));
  let c = crypto::secure_id_parse("00112233445566778899aabbccddeeff") ?? a;
  print(to_string(c));
  print(to_string(crypto::secure_id_parse("not hex") == none));
}
```

```text
32
false
00112233445566778899aabbccddeeff
true
```

A `proof` is a signed claim: the canonical, context-bound message of `crypto/verification/seal.js`
(the tag `RUU-SEAL`, the algorithm `ed25519`, a context string and a payload, each length-prefixed)
followed by an Ed25519 signature over it. `crypto::prove(key, context, payload)` makes one from an
Ed25519 seed held as a `secret`; the context must not be empty, or it traps. `crypto::verify_proof(public,
context, proof)` gives `?verified`: `none` unless the proof is well formed, was made for exactly that
context and the signature is valid under `public`. A `verified` is the payload of a proof that passed,
and the only way to get one is that check, so a function that takes a `verified` knows the check ran.
`crypto::verified_payload(v)` reads the bytes back. `crypto::proof_to_bytes` and
`crypto::proof_from_bytes` move a proof over a wire; the second only checks the layout, never the
signature, and gives `none` for a malformed one. Signing is deterministic, so equal inputs give equal
proofs. A proof is public data: anyone can read its payload, and it proves who signed it, not that
the payload is secret. It does not replay-protect by itself: put a nonce or a time in the payload or
the context. The browser build has no Ed25519, so `prove` and `verify_proof` refuse there. The rest
runs the same on the interpreter, `js`, `llvm` and `wasm`.

```ruu
fn payload_of(pubk: bytes, ctx: string, p: proof) -> ?bytes {
  let v = crypto::verify_proof(pubk, ctx, p)?;
  return crypto::verified_payload(v);
}

fn main() {
  let key = crypto::secret_from_bytes(crypto::from_hex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60"));
  let pubk = crypto::ed25519_public(key);
  let p = crypto::prove(key, "login", crypto::utf8("hello"));
  print(to_string(payload_of(pubk, "login", p) == none));
  print(to_string(payload_of(pubk, "other", p) == none));
  print(crypto::to_hex(payload_of(pubk, "login", p) ?? crypto::utf8("")));
}
```

```text
false
true
68656c6c6f
```

There is no literal for a `proof` or a `verified`, so a `let` of one of those types needs a value
from these functions:

```ruu-fail
fn main() {
  let p: proof;
  print("ok");
}
```

```text
2:3: error[E0203]: 'let p' needs an initial value
   |
 2 |   let p: proof;
   |   ^
```

An integer type has a fixed range and both ends are enforced. A literal outside the range of
its type is a compile error, and an operation that leaves the range traps at run time instead
of wrapping.

```ruu
fn main() {
  let a: int8 = 127;
  let b: int16 = 32767;
  let c: int32 = 2147483647;
  let d: int64 = 9223372036854775807;
  let e: uint8 = 255;
  let f: uint64 = 18446744073709551615;
  print(to_string(a));
  print(to_string(b));
  print(to_string(c));
  print(to_string(d));
  print(to_string(e));
  print(to_string(f));
}
```

```text
127
32767
2147483647
9223372036854775807
255
18446744073709551615
```

```ruu-fail
fn main() {
  let small: int8 = 128;
  print(to_string(small));
}
```

```text
2:21: error[E0210]: literal 128 does not fit in int8 (-128..127)
   |
 2 |   let small: int8 = 128;
   |                     ^
```

```ruu-fail
fn main() {
  var x: int8 = 127;
  x += 1;
  print(to_string(x));
}
```

```text
3:5: runtime error [overflow] integer overflow: 128 does not fit in int8
```

`int128` and `uint128` hold their full range on every backend. The `llvm` and `wasm` backends
keep a 128-bit value in a 16-byte cell the aggregate owns, and refuse only a `Vec` or a fixed
array of them (section 16, and `docs/BACKENDS.md`).

```ruu
fn main() {
  let big: int128 = 170141183460469231731687303715884105727;
  let mask: uint128 = 340282366920938463463374607431768211455;
  print(to_string(big));
  print(to_string(mask));
}
```

```text
170141183460469231731687303715884105727
340282366920938463463374607431768211455
```

`bool` is `true` or `false`. `&&`, `||` and `!` work on it, and `if`, `while` and `assert`
require it; there is no truthiness. `string` is a sequence of Unicode code points: `len` and
`string::char_len` count code points, `string::byte_len` counts UTF-8 bytes. A string is read
as bytes rather than indexed: `binary::from_utf8(s)` gives its UTF-8 bytes (a copy of the
string's buffer), `binary::get(b, i)` reads one byte as a `Result<uint8>` with a `uint64`
index, and `string::slice(s, i, j)` returns a substring. A string cannot be indexed or
iterated (`E0209`, `E0214`) and there is no character literal. Strings compare
with `==`, `!=` and the ordering operators, and `+` concatenates two strings. A `string`
concatenated with anything else is a type error: numbers go through `to_string` first, or
through a `{...}` hole in a literal.

An array parameter written without a length is a window: `fn sum(xs: [int64]) -> int64` accepts an
`[int64; N]` for any N, and `len(xs)` and `xs[i]` work against the length the caller passed, which
the callee receives as a value rather than reading out of the type. Nothing is copied: the window is
a borrowed view of the caller's array. A `Vec<T>` fits a window parameter too, and passing one is
borrowing rather than moving, so the caller can use the Vec again afterwards; the callee reads the
Vec's buffer and length. A window can be written through: `fn fill(w: &mut [int64])` called as
`fill(&mut v)` writes into the caller's Vec, and the borrow checker refuses a `&mut` window beside a
read of the same Vec in one call (E0702). A window cannot be stored in a field or returned.

A `string` fits a `[uint8]` window by the same rule, and the window is over the string's BYTES, not
its characters: `fn count(s: [uint8]) -> int64` called as `count("héllo")` returns 6, not 5, and
`s[2]` is the continuation byte of `é`. On `llvm` and `wasm` this costs nothing, because a string
there is already a byte pointer and the window's length is its `strlen`. On the interpreter and
`js`, whose strings are JS strings, the call site converts the string to bytes once per call, an
allocation the size of the string, and never per index.

An array and a `Vec` are blocks of eight-byte slots whatever the element type is, so an index reads
the element at its own width out of that slot: an `int32` slot is read as an int32 and widened, a
`bool` slot as a bool. A `[uint8]` window is the one packed buffer in the compiled code, because it
is over a `string`'s bytes, so its elements are one byte apart; an array or a `Vec` of bytes does not
fit one, because eight-byte slots are not a packed run. Read a byte out of a byte container with
`binary::get`.

A `bytes` value is a sequence of bytes and can be walked: `for b in data { }` binds each byte in
order as a `uint8`, so `for b in binary::from_utf8(s)` reads a string's bytes without an index and
without a `Result` to match per byte. A string itself cannot be iterated or indexed (`E0214`,
`E0209`); the loop is over bytes, not text.

`+` on strings allocates a new string and copies both sides, every time. A loop that builds a
string therefore has to assign the result back to the same local, as one `+` chain:
`s = s + piece + "\n"`. That shape is the fast path: the compiler folds the whole chain into
the runtime's amortised append (a buffer that doubles its capacity), so the loop is linear.
Anything else copies: `s = s + a + b` is folded, but `s += a` followed by a separate
`s = s + b`, a call that returns a new string each time, or appending to a field or an element
of a vector is not. When a program that builds a large string gets slow or is killed for
memory, look for a `+` that is not the folded chain shape.

```ruu
fn main() {
  let f: float32 = 1.5;
  let g: float64 = 2.25;
  print(to_string(f + g as float32));
  let ok = true && !false;
  print(to_string(ok));
  print(to_string("a" < "b"));
  print("abc" + "-" + to_string(3));
}
```

```text
3.75
true
true
abc-3
```

`float32` and `float64` are IEEE binary floats and are not exact: `0.1 + 0.2` prints
`0.30000000000000004`. That is why money is a separate type. All three backends run them:
`llvm` and `wasm` lower the type as IEEE-754 doubles with the interpreter's semantics, which
`docs/BACKENDS.md` documents and `conformance/programs/88_float32_literals.ruu` exercises on
both, and the float natives are among the std calls they lower: `math::sqrt_float` and
`math::abs_float` are compiled, so `conformance/programs/35_floats.ruu` and
`88_float32_literals.ruu` build and print the same through `llvm` and `wasm` as through
`ruu run`. What those two lack is the few standard-library calls the backend has no lowering
for: such a call is refused by name (`no function is compiled for '<name>'`) instead of being
approximated, and `docs/BACKENDS.md` lists what is wired.

### decimal and money

`decimal` is an exact base-10 number: a value plus a scale, with no rounding unless you ask for
it. `+`, `-` and `*` are exact. `/` is not allowed on `decimal` or `money` (E0211), because a
quotient needs a scale and a rounding rule; `div_round(a, b, scale, mode)` supplies both. The
seven modes are `down` (toward zero), `up` (away from zero), `floor`, `ceil`, `half_up`,
`half_down` and `half_even`.

`money` is an amount of currency with the same exact arithmetic. A decimal literal takes the
type `money` when `money` is expected. `money + money`, `money - money` and `money * decimal`
are allowed; `money + decimal` and `decimal / money` are not, and the checker says so. Division
on `money` needs `div_round` exactly like `decimal`. Casting between `money` and `decimal` is
allowed in both directions.

```ruu
fn main() {
  let price = 19.99d;
  let qty = 3;
  let total = price * qty as decimal;
  print(to_string(total));
  print(to_string(total + 0.01d));
  print(to_string(div_round(10.00d, 3d, 2, "half_even")));
  print(to_string(div_round(10.00d, 3d, 2, "half_up")));
  print(to_string(div_round(10.00d, 3d, 2, "floor")));
  print(to_string(div_round(10.00d, 3d, 2, "ceil")));
  print(to_string(div_round(10.00d, 3d, 2, "down")));
  print(to_string(div_round(10.00d, 3d, 2, "up")));
  print(to_string(div_round(10.00d, 3d, 2, "half_down")));
  let m: money = 12.50d;
  print(to_string(m + 2.50d));
  print(to_string(m * 2d));
  print(to_string(m as decimal));
}
```

```text
59.97
59.98
3.33
3.33
3.33
3.34
3.33
3.34
3.33
15.00
25.00
12.50
```

The scale is part of the value, so `19.99d + 0.01d` is exactly `20.00d`. Division always names
its scale and its mode, which is why an amount never changes because of an implicit rounding.

### Tuples

A tuple is a fixed list of values of any types: `(1, "two", true)` has type
`(int32, string, bool)`. Fields are read by position with `.0`, `.1`, and so on, and a tuple
can be taken apart by a `let` or a `match` pattern. `to_string` prints a tuple in parentheses.

```ruu
fn main() {
  let t = (1, "two", true);
  print(to_string(t.0));
  print(t.1);
  print(to_string(t.2));
  let (a, b, c) = t;
  print(to_string(a) + " " + b);
  let nested = ((1, 2), 3);
  let (inner, z) = nested;
  print(to_string(inner.1 + z));
  print(to_string(t));
}
```

```text
1
two
true
1 two
5
(1, two, true)
```

One rough edge: `t.0.1` does not parse, because the lexer reads `0.1` as a float before the
parser sees a field access. Destructure the outer tuple first, as above.

### Arrays

`[T; N]` is a fixed array of `N` values of `T`. A literal `[10, 20, 30]` infers `[int32; 3]`,
and the annotation `[int32; 3]` on a `let` fixes it. `len` gives the length as `uint64`, `xs[i]`
reads an element and `xs[i] = v` writes one. The index must be unsigned, and a literal index
outside the array is a compile error (E0218) while a run-time index is checked and traps with
`[bounds]`. An array can be iterated by value, which copies it, or by reference. There is no
`[value; count]` repeat syntax.

```ruu
fn main() {
  let xs: [int32; 3] = [10, 20, 30];
  print(to_string(len(xs)));
  print(to_string(xs[0] + xs[2]));
  var total: int32 = 0;
  for x in xs {
    total += x;
  }
  print(to_string(total));
  print(to_string(xs));
}
```

```text
3
40
60
[10, 20, 30]
```

### Vec

`Vec<T>` is a growable vector, the one standard type that owns a buffer. `Vec::new()` needs the
element type from context, `Vec::from([a, b, c])` takes it from an array. Methods are
`push`, `pop` (which returns `?T`), `len`, `is_empty`, `get` (which returns `?T`), `set`,
`insert(i, x)` (shifts the tail right; `i == len` appends), `remove(i)` (returns the element and
shifts the tail left), `clear`, and indexing with `v[i]`, which traps when the index is out of range, as do `set`,
`remove(i)` for `i >= len` and `insert(i, x)` for `i > len`. `to_string` and
`==` are structural. A `Vec` is a move type, not a copy type: `let b = a;` moves `a`.

```ruu
fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(3);
  v.push(7);
  print(to_string(v.len()));
  print(to_string(v[0]));
  print(to_string(v.get(9) ?? -1));
  print(to_string(v.pop() ?? -1));
  print(to_string(v.is_empty()));
  let w = Vec::from([1, 2, 3]);
  print(to_string(w));
  for x in &w {
    print("item " + to_string(x));
  }
}
```

```text
2
3
-1
7
false
[1, 2, 3]
item 1
item 2
item 3
```

### Optionals

A present value is built by writing the value where an optional is expected, and an absent one by
writing `none`; there is no constructor call. The pattern side is spelled in lower case as well,
`some(x)` and `none`. Both halves of that spelling are easy to get wrong in the same way, and the two
diagnostics below are what the mistake looks like:

```ruu-fail
fn f() -> ?int64 { return Some(1); }

fn main() { print(to_string(f() ?? 0)); }
```

```text
1:27: error[E0100]: unknown name 'Some'; define it with `fn Some(...)`, import the module that provides it, or check the spelling
   |
 1 | fn f() -> ?int64 { return Some(1); }
   |                           ^
```

```ruu-fail
fn f(v: ?int64) -> int64 {
  match v {
    Some(_) => { return 1; }
    none => { return 0; }
  }
}

fn main() { print(to_string(f(1))); }
```

```text
3:5: error[E0212]: an enum variant pattern cannot match ?int64
   |
 3 |     Some(_) => { return 1; }
   |     ^
```

`?T` is an optional: either a `T` or `none`. A plain `T` may be used where `?T` is expected, so
`let p: ?Point = Point { x: 4, y: 5 };` is the way to build a present value. `x?` unwraps an
optional and returns `none` from the enclosing function when it is `none`; `x?.field` reads a
field and gives `none` when `x` is `none`; `x?.method(args)` calls a method on the value inside
and gives `none` when `x` is `none`, without evaluating the arguments. A method that returns
`?T` through `?.` gives a `?T` rather than a `??T`, and one that returns nothing stays a plain
statement. A field that is itself optional also gives `?T` through `?.`, because `none` is one
value at run time. `?.` starts an optional chain: a plain `.field` or `.method(args)` written
right after it continues the chain, so `a?.b.c` means `a?.b?.c` and gives one `?T`. The receiver
is evaluated once, and a `none` anywhere in front skips everything after it, arguments
included. A chain ends at a closing parenthesis, so `(a?.b).c` is an error, and a field that
is declared optional needs its own `?.` (`a?.m?.x`, not `a?.m.x`). Indexing does not continue
a chain. A method that takes `&mut self` needs a `var` receiver, as everywhere else. `a ?? b`
supplies a fallback: the left side must be optional, the result has its payload type, and `b` is
evaluated only when `a` is `none`. `??` groups to the left, so `a ?? b ?? c` needs `b` optional. `core::is_none` and `core::or_else` are the library helpers.

```ruu
struct Point { x: int32, y: int32 }

fn half(x: int32) -> ?int32 {
  if x % 2 != 0 { return none; }
  return x / 2;
}

fn origin() -> ?Point { return none; }

fn main() {
  print(to_string(half(8) ?? -1));
  print(to_string(half(3) ?? -1));
  print(to_string(origin()?.x ?? -1));
  let p: ?Point = Point { x: 4, y: 5 };
  print(to_string(p?.y ?? -1));
  print(to_string(core::is_none(origin())));
}
```

```text
4
-1
-1
5
true
```

`bump` takes `&mut self`, so it needs a `var`; a `none` receiver skips the call and its
arguments, which is why `side()` does not print on the last line:

```ruu
struct Counter { n: int32 }

impl Counter {
  fn get(&self) -> int32 { return self.n; }
  fn bump(&mut self) { self.n = self.n + 1; }
  fn add(&self, k: int32) -> int32 { return self.n + k; }
}

fn side() -> int32 { print("side"); return 1; }

fn main() {
  var c: ?Counter = Counter { n: 7 };
  var gone: ?Counter = none;
  c?.bump();
  gone?.bump();
  print(to_string(c?.get() ?? -1));
  print(to_string(gone?.get() ?? -1));
  print(to_string(c?.add(side()) ?? -1));
  print(to_string(gone?.add(side()) ?? -1));
}
```

```text
8
-1
side
9
-1
```

### Result

`Result<T>` is the standard way to report a failure as a value. It comes from the prelude, so
it needs no import:

```ruu check
enum Result<T> { Ok(T), Err(StdError) }
struct StdError { code: string, message: string }
```

`core::ok(v)` and `core::err(code, message)` build one, and a library call that can fail returns
one. `match` on a `Result` may write the arms as `Result::Ok(n)` and `Result::Err(e)`, or as
`Ok(n)` and `Err(e)` when the matched value is a `Result` and the checker can infer which enum
it is. `?` unwraps `Ok` and returns the `Err` (section 12).

```ruu
fn parse(text: string) -> Result<int64> {
  return string::parse_int(text);
}

fn main() {
  match parse("12") {
    Ok(n) => { print("ok " + to_string(n)); }
    Err(e) => { print("err " + e.code); }
  }
  match parse("nope") {
    Ok(n) => { print("ok " + to_string(n)); }
    Err(e) => { print("err " + e.code + ": " + e.message); }
  }
}
```

```text
ok 12
err std::bad_number: "nope" is not an integer
```

### No implicit conversions

There are no implicit numeric conversions at all. `int32` and `int64` do not mix in arithmetic,
and an `int32` is not accepted where an `int64` is expected; `as` is required. `as` between
integers range-checks the value and traps with `[overflow]` when it does not fit. A float
cannot become a `decimal` (`E0207`, on purpose: a binary float has no exact decimal value), and
a `secret` cannot be cast or compared at all.

```ruu-fail
fn main() {
  let a: int32 = 1;
  let b: int64 = 2;
  print(to_string(a + b));
}
```

```text
4:21: error[E0201]: operator '+' cannot be applied to int32 and int64 (there are no implicit numeric conversions; use `as`)
   |
 4 |   print(to_string(a + b));
   |                     ^
```

## 3. Variables

`let` binds a name to a value that will not change; `var` binds a name that will. Assignment,
including the compound forms `+= -= *= /= %=`, needs a `var`. A binding's type comes from the
annotation when there is one and from the initial value otherwise, and a `let` always needs an
initial value (E0203).

There is no shadowing inside a scope: a second binding of the same name in the same scope is
E0102. An inner block is a different scope, so it may reuse a name from an enclosing block; the
inner binding lives only to the end of that block.

```ruu
fn main() {
  let name = "Mona";
  var count: int64 = 2;
  count += 3;
  count *= 2;
  print(name + " " + to_string(count));
  {
    let inner = 1;
    print(to_string(inner));
  }
}
```

```text
Mona 10
1
```

```ruu-fail
fn main() {
  let x = 1;
  let x = 2;
  print(to_string(x));
}
```

```text
3:3: error[E0102]: 'x' is already declared in this scope
   |
 3 |   let x = 2;
   |   ^
```

Two more declaration items exist. `const NAME: T = value;` declares a compile-time constant
that any function can read. `type Name = T;` is an alias: it is another spelling for the type
and adds no checking of its own.

```ruu
type Meters = int64;

const LIMIT: int64 = 5;
fn main() {
  let d: Meters = 3;
  print(to_string(d));
  print(to_string(LIMIT));
}
```

```text
3
5
```

`comptime const NAME: Type = expression;` is a constant whose value is computed while the program
is compiled and then baked in as a literal, so it costs nothing at run time: a loop over a hundred
values becomes the number it produced. The expression may call any function that is available at
compile time - pure computation over values and other constants - and it may not read a file, the
clock, the program's arguments or the network: that work happens at run time, and a comptime
constant that needs it is refused by name and position (E0245) rather than quietly deferred. A
comptime value must be a number, a string, a bool or `none`, because it becomes a literal.

THE RULE IS THE CAPABILITY TABLE, and it is a rule about the build rather than about purity for its
own sake: a build must be a function of its sources, and a value that came from a file, the clock, the
arguments, the network or a random source makes the same sources produce different binaries. So a
call is refused when the function it names carries a capability at all - `fs.read`, `fs.write`,
`time.clock`, `os.args`, `net.connect`, `random`, `process.spawn`, `ffi` - which means a new entry
point is covered the day it is added rather than the day someone remembers this check. The refusal is
reported at the CALL, not at the constant, and the check follows calls into the program's own
functions: `comptime const S = helper()` where `helper` reads a file is refused at the line that
reads. Two builds of the same source are byte-identical, which is the property this exists for.

The use that makes it worth having is a hash or a table you would otherwise compute by hand: an
FNV-1a 32-bit loop written as an ordinary function, called once as
`comptime const FORMAT_ID: int64 = fnv1a32("order:v1:item,qty,price")`, costs nothing at run time
and can be checked against the published vectors for the empty string and for `"foobar"`.

A comptime constant whose declared type is a fixed-size array is a TABLE: the function may build the
values with a `Vec` and a loop, and the result is baked in as an array literal, element by element.
`comptime const CRC32: [int64; 256] = crc32_table();` generates the CRC-32 table while compiling, so
the program reads the table and never generates it. The length must match the declared type exactly
(a short or long table is refused naming both numbers), every element must be a literal (an element
that is not is refused by its index), and a sequence that cannot be produced while compiling refuses
the whole constant rather than falling back to building it at start-up.

A table is a constant block in the program's data, not something built at start-up: every backend
emits it as a block of the same eight-byte slots a runtime array allocates, so the program reads it
and nothing runs. Numbers, bools and floats work on all four backends. A table of STRINGS works on
the interpreter, js and llvm, and the wasm backend refuses it by name, because a pointer cannot go
into a static initializer there (`ptrtoint` in one is rejected by the C compiler under it); a table
of numbers, bools or floats is the way to carry data to wasm.
## 4. Functions, parameters, references and `&mut`

A function is `fn name(params) -> Ret { body }`; without `-> Ret` it returns `()`. Parameters
are `name: type`, separated by commas. The last expression of a block is its value, so a
function can end in an expression instead of a `return`. `return` works anywhere and returns
early; `return;` is the unit return.

```ruu
fn fib(n: int64) -> int64 {
  if n < 2 { return n; }
  return fib(n - 1) + fib(n - 2);
}

fn greet(name: string) {
  print("hello, " + name);
}

fn max3(a: int32, b: int32, c: int32) -> int32 {
  if a >= b && a >= c { return a; }
  if b >= c { b } else { c }
}

fn main() {
  greet("Ruu");
  print(to_string(fib(10)));
  print(to_string(max3(4, 9, 2)));
}
```

```text
hello, Ruu
55
9
```

A parameter may declare a default, `greeting: string = "ahlan"`, and a call may then leave that
argument out; the omitted parameter takes the declared value. The default is a constant literal the
declaration supplies, so it is copied into the call rather than evaluated there - a string default
is a pointer into the program's own data, so it owns no block and nobody frees it - and anything
that calls or names something is refused (E0239). A parameter with no default must still be given.
A call may also name the parameter it is filling, `greet(name = "mona")`, and then the order of the
named arguments does not matter. Positional arguments still come first: a positional argument after
a named one is refused (E0241), as is the same parameter given twice (E0241). A name that is not a
parameter of the callee is refused with the nearest parameter named (E0240); if that name is a
variable in scope the message names the parentheses instead, because `f((x = 1))` is the assignment
the writer meant. Names are matched in the checker against the callee's signature, so a named
argument reaches a function, a method and a call through `&dyn Trait` alike, and no backend sees it.

A trait method and the implementation of it must declare the same default for a parameter, or
neither, and the same value when both do (E0243). A caller holding `&dyn Trait` fills in the
trait's default and a caller holding the concrete type fills in the implementation's, so two
different declarations would give one method two answers.
```ruu
fn greet(name: string, greeting: string = "ahlan") -> string { return greeting + " " + name; }

fn main() { print(greet("mona")); print(greet("mona", "sabah")); }
```

```text
ahlan mona
sabah mona
```

A parameter marked `borrowed` is the caller's value: the callee may read it, measure it and pass
it on to another `borrowed` parameter, and may not keep it - returning it, putting it in a struct
literal, or assigning it into a field or an element is E0708. The modifier says what the signature
promises, so a caller can pass a value it still needs. It is the keyword an `extern "C"` result
already uses to answer who owns a buffer. `borrowed` and `mut` cannot be combined (E0709), a move
type such as `Vec<T>` cannot be lent yet and is refused by name (E0709), and a borrowed value is
not tracked through a call into a function that keeps it.

```ruu
fn measure(borrowed s: string) -> int64 { return len(s) as int64; }

fn main() {
  let s = "hi" + "there";
  print(to_string(measure(s)) + " " + s);
}
```

```text
7 hithere
```

A parameter of type `&T` borrows a value and a parameter of type `&mut T` borrows it for
writing. Reading through a reference needs `*`, and writing needs `*place = value`. A call
passes a reference with `&x` or `&mut x`, and `&mut` needs a `var` place. A reference is not
the value: `x + 1` where `x: &mut int32` is E0201, and returning `x` where `int32` is expected
is E0200, because the reference has to be dereferenced.

```ruu
fn bump(x: &mut int32) {
  *x = *x + 1;
}

fn read(x: &int32) -> int32 { return *x; }

fn fill(xs: &mut Vec<int64>) {
  xs.push(9);
}

fn main() {
  var n: int32 = 41;
  bump(&mut n);
  print(to_string(read(&n)));
  var v: Vec<int64> = Vec::from([1]);
  fill(&mut v);
  print(to_string(v.len()));
}
```

```text
42
2
```

A function type is written `fn(int32) -> int32`. A named `fn` item is a value of its function
type, so `let f = add;` works, and so does passing `add` where `fn(int32, int32) -> int32` is
expected. Closures have the same function types (section 9).

```ruu
fn add(a: int32, b: int32) -> int32 { return a + b; }

fn apply(f: fn(int32, int32) -> int32, a: int32, b: int32) -> int32 {
  return f(a, b);
}

fn main() {
  let f = add;
  print(to_string(f(1, 2)));
  print(to_string(apply(add, 20, 22)));
}
```

```text
3
42
```

### async functions and await

An `async fn` is declared like any other function, with one rule about its signature: every
async function except `main` declares `-> int64` and takes only `int64` parameters, and
`async fn main()` takes nothing and returns nothing. Calling one does not run it: the call builds
a task, and `await` runs the body and gives back its value. The task is lazy, so the output order
follows the `await`s, not the calls.

```ruu
async fn twice(n: int64) -> int64 {
  print("twice " + to_string(n));
  return n * 2;
}

async fn main() {
  let a = twice(21);
  print("built");
  let r = await a;
  print("got " + to_string(r));
}
```

```text
built
twice 21
got 42
```

`await` is allowed in three positions: as a `let` initialiser, as a `return` value, and as a
statement on its own; inside a `while` body it is allowed too. Anywhere else the checker refuses
it with `error[E0800]: await must be a let initializer, return value or statement in this gate`,
so `print(to_string(await f()))` is written as two lines. Only an async function may `await`
(`error[E0800]: await requires an async function`); a plain `fn main()` cannot.

The subset is deliberately narrow, and the checker refuses the rest with a located error:

- `string`, `bool`, `float64` and aggregate parameters or results, and a return type other than
  `int64`, give `error[E0800]: async gate requires int64 parameters/results, unit main and no
  contracts`. An async function that returns nothing has to return an `int64` anyway;
- an async function cannot be a method: `error[E0900]: async methods is not supported by the
  checker yet`. A generic async function is refused too (`error[E0800]: generic async functions
  are not supported`), and so is a contract on one (the gate's int64-and-no-contracts error);
- `for` is not available inside an async body (`For is not supported in async functions yet`);
  `while` is;
- a blocking `concurrent::` call is refused directly in an async body; a synchronous function it
  calls may still block, so do not hide blocking work behind an ordinary function;
- there is no cancellation and no `Future<T>` value to store and await twice: `await` consumes
  the task (`error[E0701]: ... was already moved`), and a task that is never awaited never runs.

Execution is sequential on every surface. The interpreter and the `js` backend run the body when
the await is reached; `llvm` and `wasm` lower it the same way, on the calling thread, with no
scheduler and no second thread, so a trap inside the body reports the same message and the same
source position as anywhere else. The structured task extension (`concurrent::start_int64`,
`concurrent::task_result`, `concurrent::cancel_task`) is a separate gate: the interpreter and
`js` run it, `llvm` and `wasm` refuse it at build time. For actual parallelism use
`concurrent::spawn_int64`, `spawn_vec_int64` (a worker that carries an owned `Vec<int64>`, copied) and
`join_int64`, described in `docs/CONCURRENCY.md`.

## 5. Structs and invariants

A struct is a list of named fields. A field may declare a default, `balance: int64 = 0`, and a
literal may then leave that field out: `Account { owner: "Mona" }` is
`Account { owner: "Mona", balance: 0 }`. A field with no default must still be named (E0215), and
a field the literal does name keeps the value it is given, even when that value is the default.
A default is a constant literal the declaration supplies, written once and evaluated nowhere, so
it cannot call a function or name a constant (E0237), and a generic struct cannot declare one
(E0238) because its field types are only known once it is instantiated. Fields are read with
`.name` and written with `.name = value` on a `var`. A
struct whose fields are all copy types is itself a copy type (section 10); a struct holding a
`Vec`, a `&dyn` trait object or another move type is a move type.

```ruu
struct Card {
  pub title: string,
  pub radius: int32 = 12,
  pub shadow: bool = true,
}

fn main() {
  let plain = Card { title: "note" };
  let sharp = Card { title: "note", radius: 0 };
  print(plain.title + " " + to_string(plain.radius) + " " + to_string(plain.shadow));
  print(sharp.title + " " + to_string(sharp.radius) + " " + to_string(sharp.shadow));
}
```

```text
note 12 true
note 0 true
```

Inside `impl Type { ... }` a method may take `self` (by value, copied if the type is a copy
type), `mut self` (by value into a mutable local, so changes do not reach the caller), `&self`
(shared borrow) or `&mut self` (mutable borrow, needs a mutable place and a `var`). `x.m(args)`
borrows `x` for you; `Type::m(&x, args)` is the same call written out. An associated function
has no `self` and is called `Type::new(...)`. `Self` names the type inside the block, in types,
in literals and in `Self::new(...)`.

`invariant expr` inside a struct body is a condition that must hold for every value of the
type. The checker and the interpreter enforce it when a struct literal is built and after every
assignment to a field. A violated invariant traps with `[contract]` at the position of the
literal or the assignment that broke it, not at the declaration: the block below reports
`9:13`, the write, while the invariant is written on line 4.

```ruu
struct Account {
  owner: string,
  balance: int64,
  invariant balance >= 0
}

impl Account {
  fn new(owner: string) -> Account {
    return Account { owner: owner, balance: 0 };
  }

  fn deposit(&mut self, amount: int64) {
    self.balance = self.balance + amount;
  }

  fn total(&self) -> int64 { return self.balance; }
}

fn main() {
  var a = Account::new("Mona");
  a.deposit(15);
  print(a.owner + ": " + to_string(a.total()));
  a.balance = 100;
  print(to_string(a.balance));
}
```

```text
Mona: 15
100
```

```ruu-fail
struct Account {
  owner: string,
  balance: int64,
  invariant balance >= 0
}

fn main() {
  var a = Account { owner: "Mona", balance: 5 };
  a.balance = -1;
  print(to_string(a.balance));
}
```

```text
9:13: runtime error [contract] invariant of 'Account' violated
```

The invariant sees the value after the write, so a write that keeps the invariant is allowed
and one that breaks it traps. `to_string` on a struct prints `Name { field: value, ... }`, and
`==` on two structs compares them structurally.

```ruu
struct Point { x: int32, y: int32 }

fn main() {
  let p = Point { x: 1, y: 2 };
  print(to_string(p));
  print(to_string(p == Point { x: 1, y: 2 }));
}
```

```text
Point { x: 1, y: 2 }
true
```

## 6. Enums and match patterns

An enum is a set of variants, and each variant may carry fields: `enum Shape { Circle(int64),
Square(int64), Dot }`. A variant with fields is built `Shape::Circle(2)` and a variant without
fields is `Shape::Dot`. `to_string` prints the variant name.

`match` takes a value and a list of `pattern => expression` arms, and it is an expression: its
value is the value of the arm that matched. The checker requires it to be exhaustive: for an
enum every variant must be covered, for `bool` both values, and for any other type a `_` arm is
required (E0213). Arms are tried in order, so a guarded arm has to come before the arm that
would otherwise catch the same value.
Matching a reference to an enum, `match &e { ... }`, reads through the reference: the patterns
are the enum's own and a binding arm binds the payload by reference.

The pattern shapes are:

| Shape | Example |
|---|---|
| wildcard | `_` |
| binding | `n` (binds the whole value) |
| literal | `0`, `"hi"`, `true` |
| range | `4..=9` |
| or-pattern | `1 \| 2 \| 3` |
| variant with sub-patterns | `Shape::Circle(r)`, `Some(x)` |
| tuple | `(0, y)`, `(a, b)` |
| nested | `(Shape::Circle(r), 0)` |
| guard | `n if n % 2 == 0 => ...` |

A struct pattern such as `Pair { a: 3, b }` is not part of the language; bind the struct with a
name and read its fields. Every alternative of an or-pattern must bind the same names at the same types
(`C(v) | D(v)`, or `A(a, b) | B(b, a)`); anything else is `E0102`. All backends compile them.

```ruu
fn classify(n: int32) -> string {
  return match n {
    0 => "zero",
    1 | 2 | 3 => "small",
    4..=9 => "medium",
    _ => "large",
  };
}

fn main() {
  print(classify(0));
  print(classify(2));
  print(classify(7));
  print(classify(100));
  print(classify(4));
}
```

```text
zero
small
medium
large
medium
```

```ruu
enum Shape {
  Circle(int64),
  Square(int64),
  Dot,
}

fn area(s: Shape) -> int64 {
  return match s {
    Shape::Circle(r) => 3 * r * r,
    Shape::Square(a) => a * a,
    Shape::Dot => 0,
  };
}

fn main() {
  print(to_string(area(Shape::Circle(2))));
  print(to_string(area(Shape::Square(3))));
  print(to_string(area(Shape::Dot)));
  let s = Shape::Circle(4);
  match s {
    Shape::Circle(r) => { print("circle " + to_string(r)); }
    Shape::Square(a) => { print("square " + to_string(a)); }
    Shape::Dot => { print("dot"); }
  }
}
```

```text
12
9
0
circle 4
```

Tuple patterns destructure a tuple, nested patterns reach inside a variant that is itself
inside a tuple, and a binding arm can name the value it matched. `match` on a `string` compares
the text.

```ruu
enum Shape { Circle(int64), Square(int64) }

fn describe(pair: (Shape, int32)) -> string {
  return match pair {
    (Shape::Circle(r), 0) => "circle on the axis, radius " + to_string(r),
    (Shape::Circle(r), k) => "circle " + to_string(r) + " at " + to_string(k),
    (Shape::Square(a), k) => "square " + to_string(a) + " at " + to_string(k),
    _ => "something else",
  };
}

fn main() {
  print(describe((Shape::Circle(2), 0)));
  print(describe((Shape::Circle(2), 5)));
  print(describe((Shape::Square(3), 5)));
  let name = "hello";
  match name {
    "hi" => { print("greeting"); }
    "hello" => { print("hello back"); }
    _ => { print("something else"); }
  }
}
```

```text
circle on the axis, radius 2
circle 2 at 5
square 3 at 5
hello back
```

A guard is `pattern if condition`. A guard may read names bound by its own pattern. The `js`
backend compiles that too, as a labelled block that tests each arm in order, so the program below
prints the same on the interpreter and on `js`.

```ruu
enum Shape { Circle(int64), Square(int64), Dot }

fn main() {
  let s = Shape::Circle(4);
  match s {
    Shape::Circle(r) if r > 3 => { print("big circle " + to_string(r)); }
    Shape::Circle(r) => { print("small circle " + to_string(r)); }
    _ => { print("other"); }
  }
  match 5 {
    n if n % 2 == 0 => { print("even"); }
    n => { print("odd " + to_string(n)); }
  }
}
```

```text
big circle 4
odd 5
```

On `js` the same file builds and the artifact prints the same two lines. A guard runs only after
its pattern matched and bound its names, so a guarded arm that fails falls through to the next
arm exactly as on the interpreter; a guard with a side effect runs once per arm it is tried on,
and not at all for arms whose pattern does not match. `llvm` and `wasm` are covered by
`conformance/programs/65_match_guard_binding.ruu`, `77_match_guards.ruu` and `84_guard_min.ruu`,
which `npm run conformance` compares with the interpreter.

```ruu-fail
enum Color { Red, Green, Blue }

fn main() {
  let c = Color::Green;
  match c {
    Color::Red => print("red"),
  }
}
```

```text
5:3: error[E0213]: non-exhaustive match: missing Green, Blue
   |
 5 |   match c {
   |   ^
```

## 7. Traits and impl blocks

A TYPE CAN DEFINE AN OPERATOR. `impl Add for V { fn add(self, o: V) -> V { ... } }` makes `a + b`
mean `a.add(b)`: `Add` is a trait in the prelude, the impl is an ordinary impl, and the operator is
rewritten into the method call before any backend sees it, so `a + b` costs the same as the call you
would have written by hand. `Add`, `Sub`, `Mul`, `Div` and `Rem` are defined today, and only for a struct that implements them -
the built-in operators on numbers, strings and collections are unchanged, and an operator on a type
without the impl is still E0201. `/` returns `Self` like the others, and what a zero divisor means is
the implementing type's contract - with one rule: a type that cannot answer it must trap with a
position, never return a sentinel that flows onward.

`a * b` follows the same rule and the same boundary: the operator means `a.mul(b)`, so both sides
are values of the type, and `a * 2` is refused on either side rather than converting the number into
a value of the type. A type that wants to scale by a number writes `mul_int` and calls it.

A TYPE CAN DEFINE `==` AND `!=`. `impl Eq for V { fn eq(self, o: V) -> bool { ... } }` makes `a == b`
mean `a.eq(b)`, and `a != b` mean `!(a.eq(b))`: `!=` is the negation of the same call and never a
second method, so a type cannot be given two ways to disagree with itself. Without an impl, two
values of the same type are compared structurally, field by field, which is what they have always
been; the impl is consulted only where a type declares one, so no program that compiled before this
changes meaning. The method must return a bool for every pair of values of the type, because an
equality that can trap cannot be used in a match arm. A type that implements `Eq` is also asserting
its equality is an equivalence relation - reflexive, symmetric and transitive - which is what a
collection keyed by equality is entitled to assume. `impl Eq` on a primitive is refused (E0247):
equality on an `int64` is its value, and redefining it would let two equal numbers compare unequal.

A trait declares method signatures, and may give a default body. `impl Trait for Type { ... }`
implements it. The impl must provide exactly the trait's methods, with the same signatures, and
it may override a default. A missing method is E0220, a method the trait does not declare is
E0222, a method whose signature does not match is E0221, and a parameter name the two spell
differently is E0242 - the names are part of the signature, because a caller that holds the trait
writes the name the trait declares and dispatch lands in the implementation:

```ruu-fail
trait Show { fn show(&self) -> string; }
struct S { n: int32 }

impl Show for S {
  fn show(&self) -> string { return "S"; }
  fn extra(&self) -> int32 { return 1; }
}

fn main() { print(S { n: 1 }.show()); }
```

```text
6:3: error[E0222]: 'extra' is not a method of trait 'Show'
   |
 6 |   fn extra(&self) -> int32 { return 1; }
   |   ^
```

```ruu-fail
trait Show { fn show(&self) -> string; }
struct S { n: int32 }

impl Show for S {
  fn show(&self) -> int32 { return 1; }
}

fn main() { print("ok"); }
```

```text
5:3: error[E0221]: method 'show' does not match the signature declared in trait 'Show'
   |
 5 |   fn show(&self) -> int32 { return 1; }
   |   ^
```

A type can implement a trait for a primitive type, such as `impl Show for int32`.

A trait is used in two ways. As a bound (`fn f<T: Show>(x: T)`) it is checked at the
instantiation and the call is resolved statically. As a type (`&dyn Show`, `&mut dyn Show`) it
is a trait object: the value carries its vtable and the call is dispatched at run time, so one
function body serves every implementor.

```ruu
trait Named {
  fn name(&self) -> string;
  fn shout(&self) -> string { return self.name() + "!"; }
}

struct Cat { label: string }
struct Dog { label: string }

impl Named for Cat {
  fn name(&self) -> string { return "cat " + self.label; }
}

impl Named for Dog {
  fn name(&self) -> string { return "dog " + self.label; }
  fn shout(&self) -> string { return self.name() + "!!"; }
}

fn describe(animal: &dyn Named) -> string {
  return "a " + animal.name();
}

fn main() {
  let c = Cat { label: "Tom" };
  let d = Dog { label: "Rex" };
  print(describe(&c));
  print(describe(&d));
  print(c.shout());
  print(d.shout());
}
```

```text
a cat Tom
a dog Rex
cat Tom!
dog Rex!!
```

`impl` also works for the built-in `Vec<T>` and for a struct that has no trait: `impl Point {
fn ... }` is a plain method block. A method may have its own type parameters
(`fn pair<T>(&self, x: T, y: T)`), and `impl<T: Bound> Type<T>` provides its methods only where
the bound holds.

Not supported: generic traits (`trait Box<T>`, E0900), associated types, where-clauses, and
`async` methods. A trait object is not a value you can own by value; it is always behind a
reference.

```ruu-fail
trait Box<T> {
  fn get(&self) -> T;
}

fn main() {
  print("unreachable");
}
```

```text
1:1: error[E0900]: generic traits is not supported by the checker yet
   |
 1 | trait Box<T> {
   | ^
```

Trait objects run on every backend: the program above prints the same four lines through `ruu run`,
through a program built with `ruu build --backend=js`, through a native `llvm` build and through the
`wasm` module. A `&dyn` parameter is not an exception and is not refused anywhere: `fn
describe(animal: &dyn Named) -> string` builds and runs on all four backends and prints what the
interpreter prints.

## 8. Generics

Generic functions, structs, enums and impl blocks are supported, and they work by
monomorphization: every distinct list of type arguments becomes its own concrete copy, checked
like ordinary code. `largest(3, 9)` and `largest("apple", "pear")` are two functions. Type
arguments are inferred from the arguments, from the expected type, or written out as
`id::<int64>(7)` or `Pair::<int8, int8> { ... }`. A bound is checked when an instance is created
(E0230), and an operation the type argument does not support is reported at the instantiation,
pointing into the generic body.

```ruu
fn largest<T>(a: T, b: T) -> T {
  if a > b { return a; }
  return b;
}

struct Pair<A, B> { first: A, second: B }

fn main() {
  print(to_string(largest(3, 9)));
  print(largest("apple", "pear"));
  print(to_string(largest::<int64>(1, 2)));
  let p = Pair { first: 1, second: "one" };
  print(to_string(p.first) + " " + p.second);
}
```

```text
9
pear
2
1 one
```

```ruu-fail
fn largest<T>(a: T, b: T) -> T {
  if a > b { return a; }
  return b;
}

fn main() {
  print(to_string(largest(true, false)));
}
```

```text
2:8: error[E0201]: operator '>' cannot be applied to bool and bool
   |
 2 |   if a > b { return a; }
   |        ^
```

A bound is what makes an operation legal inside a generic body: `x.show()` needs `T: Show`, and
the instantiation fails when the argument's type has no impl for the trait. A generic function
that is never used is not type-checked beyond its syntax, which is a direct consequence of
monomorphization. Instantiation is capped (E0233) so that runaway polymorphic recursion
terminates.

```ruu
trait Show { fn show(&self) -> string; }

struct Pt { x: int32 }

impl Show for Pt { fn show(&self) -> string { return "pt"; } }
impl Show for int32 { fn show(&self) -> string { return "int " + to_string(*self); } }

fn label<T: Show>(x: T) -> string { return x.show(); }

fn main() {
  print(label(Pt { x: 1 }));
  print(label(7));
}
```

```text
pt
int 7
```

```ruu-fail
trait Show { fn show(&self) -> string; }

struct Pt { x: int32 }

impl Show for Pt { fn show(&self) -> string { return "pt"; } }

fn label<T: Show>(x: T) -> string { return x.show(); }

fn main() {
  print(label(7));
}
```

```text
10:14: error[E0230]: type int32 does not implement trait 'Show' (required by 'T')
    |
 10 |   print(label(7));
    |              ^
```

Not supported: generic traits, associated types, where-clauses and const generics. A type
parameter cannot be inferred from nothing, so `let v = Vec::new();` is E0231.

```ruu-fail
fn main() {
  let v = Vec::new();
  print(to_string(v.len()));
}
```

```text
2:19: error[E0231]: cannot infer type parameter T of 'Vec'; use an annotated binding, for example let v: Vec<int64> = Vec::new();
   |
 2 |   let v = Vec::new();
   |                   ^
```

## 9. Closures

A closure is `|a: int32, b: int32| expr` or `|x| { statements }`, with `||` for no parameters.
Its type is a function type, so it can be stored in a `let`, passed to a function, returned from
one, and called like a function. Parameter types may be left out when the expected function
type fixes them.

A `return` inside a closure returns from that closure, never from the enclosing function.
All explicit return values and a reachable body tail must have compatible types.
A closure that falls through without a value returns `()`.

A closure captures the variables it uses by reference, so it sees later changes to them and can
write to them when the enclosing binding is a `var`. `move |...|` copies what it captures at the
moment it is created, so later changes are invisible to it. A closure that is not `move` cannot capture a concurrency handle, because it
shares the capture cell and one call could consume the handle before the next; a `move` closure
can, except a join handle, whose copy would be a second join (`E0800`, and
`docs/CONCURRENCY.md`).

```ruu
fn main() {
  var n = 10;
  let add = |x: int32| x + n;
  n = 20;
  print(to_string(add(1)));
  var total: int32 = 0;
  let add_to_total = |x: int32| { total += x; };
  add_to_total(2);
  add_to_total(3);
  print(to_string(total));
  let moved = move |x: int32| x + n;
  n = 30;
  print(to_string(moved(1)));
}
```

```text
21
5
21
```

A closure can be passed where a function type is expected, and a function that returns a
closure returns a function type. There is no `dyn Fn` trait object: a closure is used through
its function type, not through a trait.

```ruu
fn twice(f: fn(int32) -> int32, x: int32) -> int32 {
  return f(f(x));
}

fn make_adder(n: int32) -> fn(int32) -> int32 {
  return |x: int32| x + n;
}

fn main() {
  let add5 = make_adder(5);
  print(to_string(add5(1)));
  print(to_string(twice(|x: int32| x * 3, 2)));
}
```

```text
6
18
```

A closure captures a `let`-bound local, a `var`, a parameter or another closure, and `js`
compiles all four. An earlier revision of this page recorded a `js` refusal for the `let` case;
that program builds and runs through both backends in this tree:

```ruu
fn main() {
  let d = 2;
  let half = |x: int32| x / d;
  print(to_string(half(5)));
}
```

```text
2
```

## 10. Ownership, borrowing and the rules the checker enforces

Every value has one owner. Passing a value to a function, binding it with `let`, assigning it,
returning it and using it as a struct field or array element all move it, unless its type is a
copy type. A copy type is one whose data is entirely plain: the primitive types, references,
function values, and tuples, arrays, optionals, structs and enums built only from copy types.
`Vec<T>` owns a buffer and is never a copy type, and neither is a struct that holds one. `dyn`
trait objects are not copy types either. Assigning a copy type copies it and leaves the source
usable.

Reading a field of an element in place and binding the element first are not the same thing.
`v[i].x` reads the field out of the vector and copies nothing; `let p = v[i];` followed by `p.x`
copies the whole element first. In a loop over elements, prefer the in-place read: measured on
the llvm backend at 400,000 reads of an eight-field struct, the binding path takes 50 ms and the
in-place read 13 ms, and the binding path allocates one heap block the size of the struct per
binding where the in-place read allocates none (tests/game/alloc_fieldcopy.ruu reproduces both
numbers).
A string is not a copy type: it owns its characters. Storing it into an aggregate moves it, and a
stored value is copied when it is stored a second time, so each aggregate that holds it owns a
block of its own instead of two of them sharing one buffer. The copy is not observable: a string
cannot be indexed, an aggregate element assignment replaces the slot rather than writing through
it, and no string operation changes the characters of an existing string. What a program can
observe is the cost, and the cost is one allocation of `len + 1` bytes at each store after the
first.

The checker runs after type checking and before anything executes. Its codes are:

| Code | Reported for |
|---|---|
| E0700 | using or borrowing a place that was moved |
| E0701 | moving the same place twice, or moving a part of it twice |
| E0702 | reading, writing or moving a place while it is borrowed, including two mutable borrows |
| E0703 | returning a reference to a local, or to a field of one |
| E0704 | moving out of a borrowed place |
| E0705 | assigning to a place while it is borrowed |
| E0706 | reading a value that may not have been assigned yet |
| E0707 | a reference that outlives the value it borrows |

A borrow ends at the last use of the reference, so a temporary borrow lasts one statement. A
move inside a branch is visible after the branch, unless that branch ends in `return` (the
code after it is never reached from there, so `if done { return state; }` leaves `state` usable
below), and a move inside a loop body does not escape
the loop. `print` and `to_string` read their argument and never consume it.

A reference cannot outlive the value it borrows. E0703 says that for `return`; E0707 says it for the
other way out, a block. In

```ruu-fail
fn main() {
  var a: Vec<int32> = Vec::from([1]);
  var out: &Vec<int32> = &a;
  { let b: Vec<int32> = Vec::from([2, 3]); out = &b; }
  print(to_string(out.len()));
}
```

```text
5:19: error[E0707]: 'out' borrows 'b', which died at the end of its block: a reference cannot outlive the value it borrows. Read it inside the block, or declare 'b' outside it
   |
 5 |   print(to_string(out.len()));
   |                   ^
```

A call can be the way out too. When a callee stores a `&` parameter into memory reached through a
`&mut` parameter - `out.push(v)` - the borrow lands in the caller's container. The call is refused
when the borrowed value's block ends before the block that owns the container, and allowed when the
borrowed value outlives it. The same function called from two places can be refused at one and
allowed at the other, because the answer depends on where the two blocks are, not on the function.

`out` names a dead value from the moment the block ends, so the read is `error[E0707]`. Reading it
inside the block, declaring `b` outside it, or rebinding `out` before the first read are all fine.

The same rule reaches a reference stored in a field of a struct, and it is checked per place. With
`struct Holder { r: &Vec<int32>, q: &Vec<int32> }`, storing a dying borrow into `h.r` refuses a read
of `h.r` and leaves a read of a live `h.q` alone; copying the whole value out (`let g = h;`) is
refused too, because the copy carries the dead reference somewhere nothing can see it. The record
names the place rather than the variable on purpose: a rule keyed by the variable would refuse a
read through a field that is perfectly alive, and a false rejection costs a user more than a missed
one, because there is no way around it and no way to tell it is wrong.

A reference handed to a callee whose body the analysis cannot read is kept alive by the caller. The
analysis frees a value only when it can prove nothing keeps it, and a call it cannot read is not a
proof, so the caller keeps the block rather than freeing something the callee might have stored.
The cost is measurable rather than theoretical: a closure that stores a reference, or a call through
a trait object, keeps six blocks and 128 bytes per iteration that a readable callee would not. The
rule is a boundary and not an oversight - widening it to guess at a callee nobody can read would
free a parameter for exactly the callers that cannot be checked.

What E0707 does not refuse, and what that costs. A live reference passed to a function is allowed:
nothing a callee can do extends a borrow's life except return it or store it through a reference,
and the second is refused (`fn stash(h: &mut Holder, r: &Vec<int32>) { h.r = r; }` is E0707).
Refusing every reference argument would reject ordinary code such as `f(&v)`, which is most
programs, for no gain the two rules above do not already give. E0707 refuses the borrow that would
outlive its value because the compiler releases a value at the end of the block that declared it,
and the rule is what keeps that release sound: a reference or capture that crossed the block
boundary would name memory that has already been handed back, so it is refused where it would be
read rather than left to fail later. A capture is a borrow that lives as long as the closure does,
not as long as the statement that made the closure. Handing a closure out of the block that declared
what it captured is E0707:

```ruu-fail
fn main() {
  var a: Vec<Vec<int32>> = Vec::new();
  var f: fn() -> uint64 = || a.len();
  { let b: Vec<Vec<int32>> = Vec::new(); f = || b.len(); }
  print(to_string(f()));
}
```

```text
5:19: error[E0707]: 'f' captures 'b', which died at the end of its block: a closure cannot outlive what it captures. Call it inside the block, or declare 'b' outside it
   |
 5 |   print(to_string(f()));
   |                   ^
```

Calling it inside the block, or capturing only what outlives the block, is fine.

What is left open: a reference laundered through a call that returns one of its parameters
(`let r = id(&b);`) has no origin this pass can follow, and a reference stored in a field of a
struct *local* is not tracked, because only bindings whose type is a reference are.
`tools/fuzz_ownership.mjs` generates those shapes and the rest of this page as 29 programs across
three element kinds, runs every one the checker accepts, and records what it does;
`tests/fuzz_ownership.test.js` fails if any shape becomes a hole or stops being refused. Those are the pass's stated limits, not silent holes: a
program that does either can still hold a reference to a dead value, and nothing in the compiled
output frees the value today, so it reads and leaks instead of crashing.

```ruu
struct Doc { title: string }
struct Bag { items: Vec<int64> }

fn title_of(d: Doc) -> string { return d.title; }
fn size_of(b: Bag) -> uint64 { return b.items.len(); }

fn main() {
  let d = Doc { title: "notes" };
  print(title_of(d));
  print(title_of(d));
  print(d.title);
  let b = Bag { items: Vec::from([1, 2]) };
  print(to_string(size_of(b)));
  let n: int32 = 5;
  let m = n;
  print(to_string(n + m));
}
```

```text
notes
notes
notes
2
10
```

```ruu-fail
struct Bag { items: Vec<int64> }

fn size_of(b: Bag) -> uint64 { return b.items.len(); }

fn main() {
  let b = Bag { items: Vec::from([1, 2]) };
  print(to_string(size_of(b)));
  print(to_string(size_of(b)));
}
```

```text
8:27: error[E0701]: 'b' was already moved
   |
 8 |   print(to_string(size_of(b)));
   |                           ^
```

```ruu-fail
fn main() {
  let v: Vec<int64> = Vec::from([1, 2]);
  let w = v;
  print(to_string(w.len()));
  print(to_string(v.len()));
}
```

```text
5:19: error[E0700]: 'v' was moved and cannot be used here
   |
 5 |   print(to_string(v.len()));
   |                   ^
```

```ruu-fail
fn main() {
  var n = 1;
  let shared = &n;
  let exclusive = &mut n;
  print(to_string(*shared));
}
```

```text
4:19: error[E0702]: cannot borrow 'n' mutably while it is already borrowed shared
   |
 4 |   let exclusive = &mut n;
   |                   ^
```

```ruu-fail
fn bad() -> &int32 {
  let n: int32 = 5;
  return &n;
}

fn main() {
  print("unreachable");
}
```

```text
3:10: error[E0703]: cannot return a reference to the local 'n'; it dies when this function returns
   |
 3 |   return &n;
   |          ^
```

```ruu-fail
struct Bag { items: Vec<int64> }

fn peek(b: &Bag) -> uint64 {
  let taken = *b;
  return taken.items.len();
}

fn main() {
  let b = Bag { items: Vec::from([1]) };
  print(to_string(peek(&b)));
}
```

```text
4:15: error[E0704]: cannot move out of '*b'; copy it or borrow instead
   |
 4 |   let taken = *b;
   |               ^
```

Reading an owning field of a borrowed struct gives you a copy, and the struct keeps its own value:
`let v = w.pairs;` inside `fn f(w: &mut W)` copies the `Vec` and leaves `w.pairs` in place, so the
caller still reads its own pairs when the call returns. Reading an owning field of a struct you own
moves the value out, and the field cannot be read afterwards - `let v = s.pairs;` leaves `s.pairs`
refused with E0700. The copy is a real copy: it duplicates every block the elements own, so copying a
large Vec of structs costs one allocation per element. Take it out of a loop when the field is large.

```ruu-fail
struct Counter { n: int32 }

fn main() {
  var c = Counter { n: 0 };
  let r = &c;
  c.n = 5;
  print(to_string(r.n));
}
```

```text
6:4: error[E0705]: cannot assign to 'c.n' while it is borrowed
   |
 6 |   c.n = 5;
   |    ^
```

Reading through a reference is fine as long as the reference lives: `&self` methods, `for x in
&v`, and a `collections::` call that takes `&Vec<T>` all borrow for the duration of the call.
The checker does not track a `Vec` method that needs `&mut self` against an outstanding shared
borrow the way it does for a struct field: the trunk accepts `let r = &v; v.push(4);` followed
by `r.len()`. Treat that as a gap in the checker, not as a rule to rely on.

An element read out of a `Vec` is a copy, never a move: `let w = v[0]` and `let w = v.get(0)` both
give `w` its own value, because the container keeps its element. For a Copy element that is free;
for one that owns a buffer the copy is deep, so a loop over a `Vec<Row>` copies each row, and
`&v[i]` is how to read an element without paying for that copy (`remove(i)` is how to take one
out). The interpreter, the js backend and the llvm backend all copy it, and
`tests/vec_element_copy.test.js` runs the same program on all three so a backend that hands out
the container's own element goes red instead of printing a different number.

## 11. Contracts: require, ensure, old and invariants

A function may carry `require expr` and `ensure expr` clauses between its signature and its
body. `require` is checked on entry, before the body runs. `ensure` is checked on exit, with
`result` bound to the value being returned and `old(expr)` standing for the value of `expr` at
entry. A failed clause traps with `[contract]`, and the trap position is the clause itself: the
line and column of the `require` or `ensure` that failed, not the statement that caused it.

`old()` is valid only inside an `ensure` clause (E0305). `result` is bound only inside `ensure`
too, and anywhere else it is simply not a name in scope: `unknown name 'result'` (E0100).
`docs/TYPES.md` promises E0306 for that case; the checker has no such code.

```ruu
struct Account { balance: int64 }

impl Account {
  fn deposit(&mut self, amount: int64)
    require amount > 0
    ensure self.balance == old(self.balance) + amount
  {
    self.balance = self.balance + amount;
  }
}

fn withdraw(balance: int64, amount: int64) -> int64
  require amount > 0
  require amount <= balance
  ensure result == balance - amount
{
  return balance - amount;
}

fn main() {
  print(to_string(withdraw(100, 30)));
  var a = Account { balance: 10 };
  a.deposit(5);
  print(to_string(a.balance));
}
```

```text
70
15
```

```ruu-fail
fn withdraw(balance: int64, amount: int64) -> int64
  require amount > 0
  require amount <= balance
{
  return balance - amount;
}

fn main() {
  print(to_string(withdraw(100, 30)));
  print(to_string(withdraw(100, 300)));
}
```

```text
3:18: runtime error [contract] precondition failed in 'withdraw'
```

```ruu-fail
fn abs(x: int64) -> int64
  ensure result >= 0
{
  return x;
}

fn main() {
  print(to_string(abs(-3)));
}
```

```text
2:17: runtime error [contract] postcondition failed in 'abs'
```

```ruu-fail
fn f(n: int64) -> int64 {
  let before = old(n);
  return n;
}

fn main() { print(to_string(f(1))); }
```

```text
2:16: error[E0305]: old() can only be used inside an 'ensure' clause
   |
 2 |   let before = old(n);
   |                ^
```

`assert cond, "message"` and `verify cond` are checked inside a body and trap the same way, with
`[contract]` and a message. Both are statements, not expressions, and neither is caught by
anything: a trap ends the process.

`rule` declares a function whose contract is the point of it: `rule name(params) -> T`, then
`require` and `ensure` clauses, then the body. It is an ordinary function in every other way (it
may be `pub`, generic and called like any `fn`) and the clauses work as above. The one extra
check is that a rule must carry at least one `require` or `ensure`; without one it is a parse
error (E0400). `rule` is accepted at the top level of a module, not inside an `impl` or `trait`.

```ruu
rule withdraw(balance: int64, amount: int64) -> int64
  require amount > 0
  require amount <= balance
  ensure result == balance - amount
{
  return balance - amount;
}

fn main() {
  print(to_string(withdraw(100, 30)));
}
```

```text
70
```

```ruu-fail
rule nothing(x: int64) -> int64 {
  return x;
}

fn main() { print("x"); }
```

```text
1:1: error[E0400]: rule 'nothing' needs at least one require or ensure clause
   |
 1 | rule nothing(x: int64) -> int64 {
   | ^
```

```ruu
fn main() {
  let n = 3;
  assert n > 0, "n must be positive";
  verify n < 10;
  print("checks passed");
}
```

```text
checks passed
```

## 12. Error handling: Result, `?` and where `?` is not allowed

A function that can fail returns `Result<T>`, and the caller decides what to do with the `Err`.
`?` is the shorthand: `expr?` unwraps `Ok(v)` to `v` and, on `Err(e)`, returns that error from
the enclosing function. On an optional, `expr?` unwraps the value and returns `none` on `none`.

What `?` propagates is the failure, not the whole type. On an `Err(e)` it returns `e`, a
`StdError`, from the enclosing function; on `none` it returns `none`. The success type is free:
`?` hands back the `Ok` payload whatever it is, and the enclosing function's own success type
has nothing to do with it, so `string::parse_int(text)?` inside a function returning
`Result<string>` yields an `int64` with no conversion. What the enclosing function must be able
to carry is the failure: `?` on a `Result` needs it to return a `Result`, and `?` on an optional
needs it to return an optional. So `?` is not allowed in `fn main()` while main returns `()`
(E0501), and `?` on a value that is neither an optional nor a `Result` is E0500. To use `?` in
main, declare `fn main() -> Result<()>`: when it returns `Err(e)` the program prints
`error: <code>: <message>` on stderr and exits 1, and `Ok(())` exits 0. `fn main() -> int32` is
the other form: the value is the exit code (0 to 255). All four backends (interpreter, js, llvm, wasm) support both. `os::exit(code)` ends the program from
anywhere (section 15, `os`).

```ruu
fn divide(a: int64, b: int64) -> Result<int64> {
  if b == 0 { return core::err("math::div_zero", "cannot divide by zero"); }
  return core::ok(a / b);
}

fn average(a: int64, b: int64) -> Result<int64> {
  let sum = a + b;
  let half = divide(sum, 2)?;
  return core::ok(half);
}

fn main() {
  match average(4, 6) {
    Ok(v) => { print("avg " + to_string(v)); }
    Err(e) => { print("error " + e.code); }
  }
  match average(1, 1) {
    Ok(v) => { print("avg " + to_string(v)); }
    Err(e) => { print("error " + e.code + ": " + e.message); }
  }
}
```

```text
avg 5
avg 1
```

```ruu-fail
fn main() {
  let x: ?int32 = none;
  let y = x?;
  print(to_string(y));
}
```

```text
3:12: error[E0501]: '?' needs the enclosing function to return an optional, but it returns (); to read the optional here, use '?? <fallback>' or a 'match'
   |
 3 |   let y = x?;
   |            ^
```

```ruu-fail
fn main() {
  let n: int32 = 5;
  let m = n?;
  print(to_string(m));
}
```

```text
3:12: error[E0500]: '?' needs an optional value, found int32
   |
 3 |   let m = n?;
   |            ^
```

The callee's success type and the caller's are independent, so a `Result<int64>` can be
unwrapped inside a function that returns `Result<string>`:

```ruu
fn text_of(text: string) -> Result<string> {
  let n = string::parse_int(text)?;
  return core::ok(to_string(n));
}

fn main() {
  match text_of("12") {
    Ok(s) => { print(s); }
    Err(e) => { print(e.code); }
  }
  match text_of("x") {
    Ok(s) => { print(s); }
    Err(e) => { print(e.code); }
  }
}
```

```text
12
std::bad_number
```

`?` works in a loop header, inside an if-expression and inside a match arm on both backends,
not only as its own `let` statement; the `average` example above is the simplest shape. The
match below has one arm, which binds the optional and unwraps it with `?`:

```ruu
fn half(n: int32) -> ?int32 {
  if n % 2 != 0 { return none; }
  return n / 2;
}

fn armed(n: int32) -> ?int32 {
  match half(n) {
    v => { return v?; }
  }
}

fn main() {
  print(to_string(armed(6) ?? -1));
  print(to_string(armed(7) ?? -1));
}
```

```text
3
-1
```

## 13. Modules and import

`module path;` declares the current file as a module and `import path;` brings another file's
`pub` items in under the module's name. The module loader resolves imports before the checker
runs: `import lib;` reads `lib.ruu` from the entry file's directory, checks it, and makes its
`pub` items ordinary names prefixed by `lib::`. `import util as u;` renames the prefix. Only `pub`
items are visible; a private function in the module is not. The same holds for members: a struct field, a method and an associated function of an imported type need `pub` to be used from another module (error E0404 otherwise), and a method in a trait impl follows its trait, so it needs no `pub` of its own. A module's own items shadow a std namespace of the same name, inside the module and out: a `string.ruu` that defines `char_len` makes `string::char_len` mean its own item. A path may have several segments
(`import a.b;` reads `a/b.ruu`).

A module-level `var` is a per-worker copy. A worker runs the module initializers again and starts
from the values they give, so it does not see a write its parent made before it started, and its
own writes are not visible to the parent either. The witness is 10 and 0: a program whose module
var starts at 0, whose parent sets it to 10 and then starts a worker that returns the var, gets 0
from the worker and still reads 10 itself. Re-running the initializers is the cost of this
meaning, and it is worth knowing before it is met: an initializer that opens a file, allocates or
registers something runs once per worker, not once per process. Ruu has no atomic, no lock and no
memory order, so a shared module var is not a meaning a program could use safely: any rule that
let two workers see one slot would need a way to protect it, and the language gives you none.
Per-worker copy is the only meaning that is safe to state, and the native-thread backends refuse
a worker in a program with module-level variables until they can give it that meaning.

Where a module is looked for: the entry file's directory, then the module roots the project
declares, in that order. A root is a directory listed under `"modules"` in `ruu.json` next to
the entry file, or `--module-root=<dir>` for a program built straight from a file. Nothing
above the entry directory is searched, and never the importing file's own directory: a bare
name means one file for the whole build, whatever directory the module that imports it sits in.
A name that resolves to two files is error E0402, which names both. An import that resolves
nowhere is E0401, which lists the files it looked for and says how to declare a root.

The entry file's directory is searched first, which has one consequence worth knowing before it
bites: a program named after a module it imports imports **itself**. A `foo.ruu` that contains
`import foo;` resolves to `foo.ruu`, so the import succeeds and the module it brings in is the file
doing the importing, which exports nothing. The symptom is a visibility error rather than a
missing-module one, because the import itself worked:

```text
foo.ruu:3:29: error[E0404]: 'helper' is not exported by module 'foo'
```

Rename the file (`foo_test.ruu`, `try_foo.ruu`) rather than changing the import.

One module can have one file per target. Next to the portable `gfx.ruu`, a module may ship
`gfx.llvm.ruu`, `gfx.wasm.ruu`, `gfx.js.ruu` (backend) and `gfx.canvas.ruu` (surface). `import
gfx;` reads the file for the backend the build is for, and for the surface its target draws on
before that (`--target=html` draws on a canvas, so `gfx.canvas.ruu` wins over `gfx.wasm.ruu`),
falling back to `gfx.ruu`. The recognised suffixes are `canvas`, `llvm`, `wasm`, `js` and
`interpreted`; `ruu run`, `check` and `test` resolve as `interpreted`, `ruu build` as the
backend you asked for (js by default). A plain file next to a suffixed one is one module in two
variants and is not a duplicate; two plain files, or two with the same suffix, still are
(E0402). This is how one program draws through the GLES framebuffer on a phone and through a
canvas in a browser while every file keeps a single `import gfx;`.

Two files, run as `ruu run main.ruu`:

```console
$ cat lib.ruu
pub fn double(x: int64) -> int64 { return x * 2; }
pub const LIMIT: int64 = 10;

$ cat main.ruu
import lib;

fn main() {
  print(to_string(lib::double(21)));
  print(to_string(lib::LIMIT));
}

$ ruu run main.ruu
42
10
```

`tests/reference.test.js` builds exactly these two files in a temporary directory and checks
that the output is `42` and `10`.

A path with several segments takes its prefix from the last segment, so `import a.b;` names the
items `b::triple`, not `a::b::triple`:

```console
$ cat a/b.ruu
pub fn triple(x: int64) -> int64 { return x * 3; }

$ cat nested.ruu
import a.b;

fn main() {
  print(to_string(b::triple(2)));
}

$ ruu run nested.ruu
6
```

## 14. unsafe and atomic

`unsafe { ... }` marks a block whose operations the author is taking responsibility for. Today
exactly one thing needs it: `crypto::reveal`, which turns a `secret` into its bytes. Calling it
outside an `unsafe` block is E0310, and `ruu audit` reports every `unsafe` block as an
informational finding (E-A100) so a reviewer can find them.

`secret` is an opaque byte string. It cannot be printed or converted to a string (E0303), it
cannot be compared with `==` (E0301), and it cannot be cast. `crypto::secret_eq` compares two
secrets in constant time and `crypto::secret_len` gives the length. `shield let name = secret;`
binds a secret the checker will not let you copy: passing it by value to a Ruu function is
E0313, and returning it through a reference is E0312. Crypto functions accept a shielded secret
directly, which is the point.

```ruu
fn main() {
  let a = crypto::secret_from_bytes(crypto::utf8("ab"));
  let b = crypto::secret_from_bytes(crypto::utf8("ab"));
  print(to_string(crypto::secret_eq(a, b)));
  print(to_string(crypto::secret_len(a)));
  shield let held = a;
  print(to_string(crypto::secret_eq(held, b)));
  unsafe {
    let raw = crypto::reveal(held);
    print(crypto::to_hex(raw));
  }
}
```

```text
true
2
true
6162
```

```ruu-fail
fn main() {
  let key = crypto::secret_from_bytes(crypto::utf8("k"));
  print(crypto::to_hex(crypto::reveal(key)));
}
```

```text
3:38: error[E0310]: crypto::reveal exposes secret bytes and may only be called inside an 'unsafe' block
   |
 3 |   print(crypto::to_hex(crypto::reveal(key)));
   |                                      ^
```

```ruu-fail
fn consume(s: secret) -> uint64 { return crypto::secret_len(s); }

fn main() {
  let key = crypto::secret_from_bytes(crypto::utf8("k"));
  shield let held = key;
  print(to_string(consume(held)));
}
```

```text
6:27: error[E0313]: a shielded value cannot be passed by value to this call; pass a reference (&name) or use a crypto function
   |
 6 |   print(to_string(consume(held)));
   |                           ^
```

`atomic { ... }` is a transaction over the interpreter's writes. Every write inside the block is
journaled; if the block finishes, the writes stand; if it traps, they are undone in reverse
order, including struct fields and nested atomic blocks. A trap still ends the process, so a
surviving program cannot show the rollback: `tests/interpreter.test.js` checks it in process,
and what a program can show is that a normal block keeps its writes.

```ruu
fn main() {
  var total: int64 = 1;
  atomic {
    total += 1;
    total += 1;
  }
  print(to_string(total));
}
```

```text
3
```

## 15. The standard library

The standard library is wired into the compiler: nothing has to be imported, and `string::trim`
or `math::abs_int` is a name like any other. It is 383 functions in twenty-two modules, plus two
natives that are part of the language rather than a module: `Vec<T>` (section 2) and
`crypto::` (section 14). The signatures live in `std/signatures.js` and the implementations in
`std/`, and `tests/stdlib_registry.test.js` fails when the two disagree.

Everything that can fail returns a `Result` with a stable code string, so a caller can match on
it. The codes are per module: `std::bad_arg`, `std::out_of_range`, `std::overflow`,
`std::div_zero`, `std::bad_scale`, `std::bad_rounding_mode`, `std::bad_number`, `fs::not_found`,
`fs::permission`, `fs::outside_root`, `json::bad_value`, `time::bad_format`,
`time::out_of_range`, `binary::bad_base64`, `binary::bad_utf8`, `test::failed`, and so on. A
function whose signature returns `T` rather than `Result<T>` is total for well-typed arguments;
those still return `Err('std::bad_arg')` if a value of the wrong run-time type reaches them,
which can only happen when the checker is bypassed.

### core

`type_name`, `clone`, `equal`, `to_int`, `to_float`, `to_bool`, `ok`, `err`, `is_ok`, `is_err`,
`unwrap_or`, `error_code`, `error_message`, `is_none`, `or_else`.

`clone` deep-copies a value; `equal` compares structurally; `ok`/`err` build a `Result`;
`unwrap_or` takes a `Result` and a fallback; `error_code` and `error_message` accept either a
`Result` or the error inside one and give `""` on `Ok`; `is_none` and `or_else` work on an
optional.

```ruu
fn main() {
  let v: Vec<int64> = Vec::from([1, 2]);
  print(to_string(core::clone(&v)));
  print(to_string(core::equal(v, Vec::from([1, 2]))));
  match core::to_int("42") {
    Ok(n) => { print("to_int " + to_string(n)); }
    Err(e) => { print(e.code); }
  }
  match core::to_int("4.5") {
    Ok(n) => { print("to_int " + to_string(n)); }
    Err(e) => { print("to_int " + e.code + ": " + e.message); }
  }
  let r = string::parse_int("x");
  print(to_string(core::is_err(r)));
  print(to_string(core::unwrap_or(r, -1)));
  print(core::error_code(r));
  print(to_string(core::is_none(none)));
  print(to_string(core::or_else(none, 7)));
}
```

```text
[1, 2]
true
std::bad_arg
to_int std::bad_arg: use string::parse_int to read an integer from text
true
-1
std::bad_number
true
7
```

`core::type_name` answers `int`, `float`, `string`, `decimal`, `bool`, `vec`, `struct:P` for a
struct `P` and `enum:E` for an enum `E`, and the `js` backend gives the same eight strings:

```ruu
struct P { x: int32 }
enum E { A, B }

fn main() {
  let v = Vec::from([1, 2]);
  print(core::type_name(1));
  print(core::type_name(1.5));
  print(core::type_name("s"));
  print(core::type_name(1.5d));
  print(core::type_name(true));
  print(core::type_name(v));
  print(core::type_name(P { x: 1 }));
  print(core::type_name(E::A));
}
```

```text
int
float
string
decimal
bool
vec
struct:P
enum:E
```

A cloned `Vec` can be printed, compared, passed to a `collections::` function and has its
methods called: `let w = core::clone(&v); w.len()` is 3 on both backends.

### collections

Vec helpers, none of which mutate their argument: `len`, `is_empty`, `get`, `slice`, `concat`,
`reverse`, `contains_int`, `contains_string`, `index_of_int`, `index_of_string`, `sort_int`,
`sort_string`, `sort_decimal`, `unique_int`, `unique_string`, `sum_int`, `min_int`, `max_int`,
`count_int`, plus `map` and `filter`, described below.

The Map and StrSet readers (`map_len`, `map_get`, `map_has`, `map_keys`, `map_values`,
`map_pairs`, `set_len`, `set_has`, `set_items`, and both arguments of `set_is_subset`) take
`&Map` or `&StrSet`, so `collections::map_get(&m, k)` and `collections::map_get(m, k)` are the
same call and neither copies or moves the map. The ones that return a new map or set
(`map_set`, `map_remove`, `map_merge`, `set_add`, `set_remove`, `set_union`, `set_intersect`,
`set_difference`) still take it by value, so write `m = collections::map_set(m, k, v)`.
Older code that passes `core::clone(&m)` to a reader still works.

The read-only ones take `&Vec<T>` and borrow a place for you, so `collections::len(v)` and
`collections::len(&v)` are the same call. The ones that build a new value (`sort_int`,
`reverse`, `concat`, `unique_int`, ...) take the vector by value, because they return a new one;
passing a borrowed place to those is an error. `unique_int` and `unique_string` sort before
de-duplicating. `sum_int` returns `Result<int64>` and `slice` returns `Result<Vec<T>>`, so both
are matched or unwrapped with a `match`.

`collections::map(&v, f)` and `collections::filter(&v, f)` take a closure or a function value.
`map` returns a new `Vec` of whatever `f` returns and `filter` a new `Vec<T>` of the elements for
which `f` returns `true`; the source vector is borrowed and left alone, and `f` gets a copy of
each element. A trap inside `f` stops the program instead of becoming an `Err`.

```ruu
fn triple(n: int64) -> int64 { return n * 3; }

fn main() {
  let v: Vec<int64> = Vec::from([1, 2, 3, 4]);
  let offset: int64 = 10;
  print(to_string(collections::map(&v, |x| x * 2 + offset)));
  print(to_string(collections::filter(&v, |x| x % 2 == 0)));
  print(to_string(collections::map(&v, triple)));
  print(to_string(len(&v)));
}
```

```text
[12, 14, 16, 18]
[2, 4]
[3, 6, 9, 12]
4
```

Three ordered collections, all persistent, so every update returns a new value:

- `Map` (string keys, `int64` values, sorted by key): `map_new`, `map_len`, `map_set`,
  `map_get`, `map_has`, `map_remove`, `map_keys`, `map_values`, `map_pairs`, `map_merge`.
- `StrMap` (string keys, `string` values, sorted by key): `smap_new`, `smap_len`, `smap_set`,
  `smap_get` (returns `?string`), `smap_has`, `smap_remove`, `smap_keys`, `smap_values`,
  `smap_pairs`, `smap_merge`. The readers take `&StrMap`, like the Map readers.
- `StrSet` (sorted unique strings): `set_new`, `set_len`, `set_add`, `set_has`, `set_remove`,
  `set_items`, `set_union`, `set_intersect`, `set_difference`, `set_is_subset`.

They are sorted parallel vectors, not hash tables: lookup is O(log n) and insertion is O(n).

```ruu
fn main() {
  let v: Vec<int64> = Vec::from([3, 1, 2]);
  print(to_string(collections::sum_int(&v)));
  print(to_string(collections::contains_int(&v, 2)));
  print(to_string(collections::index_of_int(&v, 2)));
  print(to_string(collections::reverse(core::clone(&v))));
  print(to_string(collections::unique_int(Vec::from([1, 1, 2]))));
  print(to_string(collections::max_int(&v)));
  print(to_string(collections::count_int(&v, 1)));
  print(to_string(collections::slice(&v, 1, 3)));
  print(to_string(collections::sort_int(v)));
}
```

```text
Result::Ok(6)
true
2
[2, 1, 3]
[1, 2]
3
1
Result::Ok([1, 2])
[1, 2, 3]
```

```ruu
fn main() {
  var m = collections::map_new();
  m = collections::map_set(m, "pear", 3);
  m = collections::map_set(m, "apple", 5);
  print(to_string(collections::map_keys(core::clone(&m))));
  print(to_string(collections::map_values(core::clone(&m))));
  print(to_string(collections::map_get(&m, "apple") ?? -1));
  print(to_string(collections::map_has(core::clone(&m), "kiwi")));
  var s = collections::set_new();
  s = collections::set_add(s, "b");
  s = collections::set_add(s, "a");
  s = collections::set_add(s, "b");
  print(to_string(collections::set_items(core::clone(&s))));
  print(to_string(collections::set_len(core::clone(&s))));
}
```

```text
[apple, pear]
[5, 3]
5
false
[a, b]
2
```

A TYPE CAN BE WALKED BY `for`. If the type has a method `fn iter(&self) -> iter::Iter<T>`, then
`for x in v` walks what that method returns, and `v` is still usable afterwards, as a `Vec`, a
string, bytes and a range already are. Nothing new is added to the language for it: the loop
becomes `for x in v.iter()`, which is the loop the module already describes. A type with no such
method is refused with "cannot iterate over ..." (E0214), the same refusal it gave before.

### iter

`import iter;` brings in lazy iterators. The module is written in Ruu and ships with the
compiler (`compiler/stdruu/iter.ruu`); a file called `iter.ruu` next to your program, or a
package named `iter`, takes its place. An `iter::Iter<T>` is a closure that yields the next
item, or `none` when the stream is over. Nothing runs until an item is asked for, so
`iter::count_from(0)` is a legal, endless source. Because it is ordinary Ruu (generics,
closures, optionals), it behaves the same on the interpreter, `js`, `llvm` and `wasm`.

Sources: `iter::range(lo, hi)` (int64, `hi` excluded), `iter::count_from(start)`,
`iter::repeat(x)`, `iter::from_vec(&v)` (the iterator keeps its own copy of the Vec) and
`iter::chars(s)`.

Adapters, which return a new `Iter`: the methods `map(f)`, `filter(f)`, `take(n)`, `skip(n)`,
`take_while(f)` and `chain(other)`, and the functions `iter::enumerate(it)` (pairs of position
and item) and `iter::zip(a, b)` (stops with the shorter side). `enumerate` and `zip` are
functions, not methods, because their result type is bigger than their input and the checker
would instantiate such a method without end.

Consumers, which run the stream: `fold(init, f)`, `count()`, `for_each(f)`, `any(f)`,
`all(f)`, `find(f)` (an optional), `collect()` (a `Vec<T>`) and `iter::sum(it)` for int64.

`for x in <an Iter>` runs the stream, with `break`, `continue` and `return` working as in any
loop:

```ruu
import iter;

fn main() {
  var total: int64 = 0;
  for x in iter::range(0, 10).filter(|n: int64| n % 3 != 0).map(|n: int64| n * n) {
    total = total + x;
  }
  print(to_string(total));
  for p in iter::enumerate(iter::chars("abc")) {
    if p.0 == 1 { continue; }
    print("{p.0}:{p.1}");
  }
  let firsts = iter::count_from(1).take_while(|n: int64| n < 5).collect();
  print(to_string(firsts.len()));
}
```

```text
159
0:a
2:c
4
```

`core::unwrap(x)` reads the value inside an optional and traps with
`runtime error [unwrap] core::unwrap on none` when it is `none`, on every backend. It is the
unwrapping `?` without the early return, for code that cannot return an optional. It is what
`for` over an `Iter` uses between `next()` and the loop variable.

Costs and limits: every item costs one closure call per adapter layer, with no fusion between
layers. `from_vec` copies the Vec up front. A closure can only be used through its function
type, so `Iter<T>` has no `dyn Iterator`; there is no user-defined iterator trait (generic
traits and associated types are not supported, section 7).

### math

`abs_int`, `abs_float`, `abs_decimal`, `sign_int`, `sign_decimal`, `min_int`, `max_int`,
`min_float`, `max_float`, `min_decimal`, `max_decimal`, `clamp_int`, `pow_int`, `pow_float`,
`sqrt_float`, `is_even`, `is_odd`, `gcd`, `lcm`, `div_floor`, `div_ceil`, `div_trunc`,
`div_euclid`, `rem_trunc`, `rem_euclid`, `div_rem`, `round_dec`, `trunc_dec`, `rounding_modes`,
`decimal_parse`, `decimal_format`, `decimal_scale`, `decimal_compare`, `decimal_is_zero`,
`decimal_is_negative`, `decimal_rescale`, `decimal_add`, `decimal_sub`, `decimal_mul`,
`decimal_div`, `decimal_abs_diff`.

`abs_int`, `clamp_int`, `pow_int`, `gcd`, `lcm`, the five division forms and the two remainder
forms return `Result<int64>`. `div_floor(-7, 2)` is `-4` (toward negative infinity) while
`div_trunc(-7, 2)` is `-3` and `rem_trunc(-7, 2)` is `-1`. `rounding_modes()` returns the seven
mode names as a `Vec<string>`.

```ruu
fn main() {
  print(to_string(math::abs_int(-4)));
  print(to_string(math::gcd(12, 18)));
  print(to_string(math::lcm(4, 6)));
  print(to_string(math::div_floor(-7, 2)));
  print(to_string(math::rem_trunc(-7, 2)));
  print(to_string(math::clamp_int(15, 0, 10)));
  print(to_string(math::pow_int(2, 10)));
  print(to_string(math::sqrt_float(2.0)));
  print(to_string(math::is_even(4)));
  print(to_string(math::round_dec(2.345d, 2, "half_even")));
  print(to_string(math::decimal_format(2.5d)));
  print(to_string(math::decimal_scale(2.50d)));
  print(to_string(math::decimal_compare(2.5d, 2.50d)));
  print(to_string(math::rounding_modes().len()));
}
```

```text
Result::Ok(4)
Result::Ok(6)
Result::Ok(12)
Result::Ok(-4)
Result::Ok(-1)
Result::Ok(10)
Result::Ok(1024)
1.4142135623730951
true
Result::Ok(2.34)
2.5
2
0
7
```

### string

`split`, `join`, `trim`, `trim_start`, `trim_end`, `replace`, `replace_all`, `find`, `rfind`,
`contains`, `starts_with`, `ends_with`, `count`, `to_upper`, `to_lower`, `repeat`, `slice`,
`char_len`, `byte_len`, `chars`, `reverse`, `is_empty`, `pad_left`, `pad_right`, `parse_int`,
`parse_float`, `format_int`, `compare`, `lines`, and the character classes `is_alphabetic`,
`is_digit`, `is_alphanumeric`, `is_whitespace`, `is_uppercase`, `is_lowercase` and
`is_punctuation`. Input checks: `is_ascii`, `is_valid_identifier`, `is_numeric_text`,
`has_control_chars` and `max_len_ok` (see docs/STDLIB.md for the exact rules).

Indices count code points and ranges are half-open `[start, end)`. `find` and `rfind` return
`?uint64`, `slice` returns `Result<string>`, `parse_int` and `parse_float` return `Result`. The
pattern and the replacement are plain text, never patterns: `replace_all("a-b", "-", "$&")`
writes `$&` literally. Case mapping uses the host's Unicode mapping, so `ß` becomes `SS` and the
length can change; an emoji with a skin tone still counts as several code points.

**A read through a stdlib call costs a block, and the same read built in does not.** On the llvm
backend, a loop-local string that is reassigned from a concat frees the value it replaces only when
the slot is read in a way the ownership proof can see through. A comparison, `print`, and the builtin
`len(s)` all keep that free. `string::byte_len(s)`, any other stdlib call that takes the string by
reference, or a copy into another local (`let t = s`) does not: the old value stays alive, one block
an iteration. So `len(s)` and `string::byte_len(s)` are not interchangeable in a hot loop - they read
the same slot and cost differently. That is a known asymmetry in the current proof rather than a rule
of the language, and it is the one place where choosing the builtin changes what the program keeps.

Edge cases, the same on every backend: `lines` splits on `\n` and `\r\n` (the `\r` of a CRLF is
not part of the line; a lone `\r` stays), and a final line break does not add an empty line, so
`lines("a\r\nb\r\n")` is `["a", "b"]` and `lines("")` is `[]`. `split(text, sep)` keeps every
empty piece: `split("", ",")` is `[""]` (one empty piece, like Python, JavaScript and Rust),
`split("a,,b,", ",")` is `["a", "", "b", ""]`, and an empty `sep` splits into characters, so
`split("", "")` is `[]`. `parse_float("-0")` is negative zero, which keeps its sign (`1.0 / x` is
`-Infinity`) but prints as `0.0` like every other float zero.

```ruu
fn main() {
  let s = "  Ruu,Language  ";
  print("[" + string::trim(s) + "]");
  print(string::to_upper("abc"));
  print(string::replace_all("a-b-c", "-", "+"));
  let parts = string::split("a,b,c", ",");
  print(to_string(parts.len()));
  print(string::join(&parts, "/"));
  print(to_string(string::char_len("héllo")));
  print(to_string(string::byte_len("héllo")));
  print(string::pad_left("7", 3, "0"));
  print(to_string(string::find("hello", "ll") ?? 0));
  print(string::repeat("ab", 2));
  print(string::reverse("abc"));
  match string::slice("hello", 1, 3) {
    Ok(part) => { print(part); }
    Err(e) => { print(e.code); }
  }
  print(to_string(string::lines("a\nb\nc").len()));
}
```

```text
[Ruu,Language]
ABC
a+b+c
3
a/b/c
5
6
007
2
abab
cba
el
3
```

The character classes follow the Unicode properties (`Alphabetic`, `Nd`, `White_Space`,
`Uppercase`, `Lowercase`, `P`), so `é`, `日` and `ß` are alphabetic and `٣` is a digit. Each takes a
string and is true when it is not empty and every code point has the property; the empty string
is false for all of them. A single character from `string::chars` is the usual argument. They
return a plain `bool`. A letter written as a base letter plus a combining mark is two code points
and the mark alone is not alphabetic, so normalize first if the text may be decomposed. The
tables come from the node that runs the program, as the case mapping does. The llvm and wasm
backends have no lowering for them yet and refuse the call by name.

```ruu
fn main() {
  var letters: uint64 = 0;
  var digits: uint64 = 0;
  var other: uint64 = 0;
  for c in string::chars("Crème brûlée 2026, 日本!") {
    if string::is_alphabetic(c) { letters += 1; }
    else if string::is_digit(c) { digits += 1; }
    else { other += 1; }
  }
  print(to_string(letters) + " letters, " + to_string(digits) + " digits, " + to_string(other) + " other");
  print(to_string(string::is_uppercase("ÀÉ")) + " " + to_string(string::is_whitespace("")));
}
```

```text
13 letters, 4 digits, 5 other
true false
```

### io

`print`, `print_line`, `eprint`, `eprint_line`, `read_line`, `read_all`.

The `print` builtin writes one line to stdout; `io::print` writes without a newline and
`io::print_line` adds one, and the `e` forms write to stderr. `read_line` returns
`Err('io::eof')` at end of input and `read_all` returns `Ok("")` when there is nothing to read.

A stdout whose reader goes away ends the program the way SIGPIPE ends a native one: exit 141
(128+13), with nothing printed. Every backend does this, so `prog | head -1` reports the same
status whichever backend built the program, instead of claiming success after the reader has
thrown most of the output away. A closed stderr is ignored and the program keeps running: stderr
is not the output the reader asked for.

```ruu
fn main() {
  io::print_line("to stdout");
  io::print("no newline");
  io::print_line("");
  match io::read_all() {
    Ok(text) => { print("stdin was " + to_string(string::char_len(text)) + " chars"); }
    Err(e) => { print(e.code); }
  }
}
```

```text
to stdout
no newline
stdin was 0 chars
```

### filesystem

`read_text`, `read_bytes`, `read_range`, `write_text`, `write_bytes`, `append_text`, `exists`, `is_file`,
`is_dir`, `size`, `list_dir`, `create_dir`, `create_dir_all`, `remove_file`, `remove_dir`,
`rename`, `join`, `basename`, `dirname`.

Errors carry `fs::not_found`, `fs::exists`, `fs::not_a_dir`, `fs::is_dir`, `fs::permission`,
`fs::io`, `fs::bad_path` and `fs::outside_root`. In every mode each path is resolved inside one
root, so `..` cannot climb out and an absolute path outside the root is refused. `ruu run` and
`ruu test` use the directory of the program being run. A built artifact is relocatable: it
uses the working directory it is started in, unless `--fs-root=<dir>` bakes another root in at
build time (`RUU_FS_ROOT` overrides it at runtime). `--fs-root` works in all three modes
and `--fs-open` lifts the confinement, after which relative paths resolve against the working
directory the program or the artifact is started in. `exists`, `is_file` and `is_dir` answer
`false` for a path they cannot use, because a `bool` position cannot carry an error. `join`, `basename` and `dirname`
are text operations and touch nothing.

```ruu
fn main() {
  fs::write_text("out.txt", "hello file");
  print(to_string(fs::exists("out.txt")));
  match fs::read_text("out.txt") {
    Ok(s) => { print(s); }
    Err(e) => { print(e.code); }
  }
  match fs::size("out.txt") {
    Ok(n) => { print("size " + to_string(n)); }
    Err(e) => { print(e.code); }
  }
  let p = fs::join("sub", "x.txt");
  print(p);
  print(fs::basename(p));
  print(fs::dirname(p));
  fs::remove_file("out.txt");
  print(to_string(fs::exists("out.txt")));
}
```

```text
true
hello file
size 10
sub/x.txt
x.txt
sub
false
```

### os

`args`, `env`, `exit`.

### network

`net::http_get(url: string) -> Result<string>` and `net::http_post(url: string, body: string) -> Result<string>`.
Plain `http://` only, no TLS and no redirects. A host is reachable only when the run names it with
`--net-allow=host[,host]`; the default is deny (`net::denied`). The full rules and error codes are in
docs/STDLIB.md, section network.

### reflect

`reflect::variant_name(e) -> string` (the variant an enum value holds) and `reflect::field_names(s) ->
Vec<string>` (a struct value's field names in declaration order). Details in docs/STDLIB.md, section reflect.

### wasm

The `wasm::` functions (18 of them: framebuffer `fb_*`, state slots `state_*` and int64 arrays `arr_*`) draw into
and keep state for a wasm or html program. They are listed in docs/WASM.md.

`os::args()` is the `Vec<string>` of arguments the program was started with, not counting the
program itself. `ruu run prog.ruu -- one "two words"` gives `["one", "two words"]` (everything
after a bare `--` belongs to the program and is never read as a `ruu` flag), and a built js
program gets the same from `node program.mjs one "two words"`. `os::env(name)` is the value of
an environment variable as `?string`: `none` when it is not set, `""` when it is set to the empty
string. `os::exit(code)` takes a `uint8`, so a code outside 0 to 255 is a type error. It stops
the program at once, from any depth, after the output written so far is out. Program arguments
and environment values are untrusted text for `ruu audit`, like stdin.

`os::args` and `os::env` are default deny, like `net::`. A run reads the arguments only with
`--cap=args` and the environment only with `--cap=env` (`--cap=args,env` for both; `run`, `test`
and `build`). Without the flag the call is a located trap with code `os::denied`, the same text on the
interpreter, `js`, `llvm` and `wasm`. A build bakes the grant in, so a built program needs no flag at run
time. Flags after a bare `--` are the program's own and never grant anything. An unknown name in `--cap`
is a usage error (exit 2). `os::exit` needs no capability. The html page grants both, because its
arguments box is the reader's own input and its environment is empty. This is an allow-list for the
program's own calls, not a sandbox: a build with a grant can read what it is allowed to read.

```ruu
fn main() {
  let args = os::args();
  print("arguments: " + to_string(args.len()));
  print(os::env("RUU_DOC_SURELY_UNSET") ?? "unset");
  if args.len() == 0 {
    os::exit(0);
  }
  print("not reached");
}
```

```text
arguments: 0
unset
```

All four ways of running a program have them: the interpreter, the `js` backend, the native
`llvm` targets (the C entry point keeps `argc` and `argv`) and the `wasm` target (WASI
`args_get` and `environ_get`). `os::exit` on Android is the one refusal: a program there is a
library inside an app, and exiting would end the app, so it is refused at build time.

### process

`process::run(argv) -> Result<int64>` starts the program named by `argv[0]` and waits for it;
`process::spawn(argv) -> Result<int64>` starts it and gives back its pid without waiting, so a
program that exits first leaves the child running on its own, the way a shell's `&` does.
`argv` is a `Vec<string>`, and `argv[0]` is looked up on `PATH` when it has no slash, so `"sh"`
finds `/bin/sh`. The child inherits this program's stdin, stdout and stderr: what it prints
arrives in the same stream and in order, and there is no pipe to drain.

A normal exit gives 0 to 255. A child killed by a signal gives 128 plus the signal number, the
shell's convention, so `SIGTERM` gives 143 on every backend. A program that cannot be started
is an `Err` and never a trap: `process::not_found` when the name does not resolve,
`process::denied` when the system will not execute it, `process::failed` otherwise, and
`std::bad_arg` for an empty `argv`.

Starting a child is the `process.spawn` capability, because the child is a whole program
running with this process's own rights. Without it both calls answer `Err(process::denied)`,
and a native binary traps with the same code and text. As with `os::`, there are two gates: a
`ruu.caps.json` grant lets the name compile, and `--cap=spawn` lets the call run.

The interpreter, the `js` backend and the native `llvm` targets have it (on Windows through
`_spawnvp` and `_cwait`, compile-verified only). Android refuses it at build time, because an
app cannot start another program: the sandbox denies exec. `wasm` refuses it at build time
too, because there are no processes there. Either refusal is a located `E-BACKEND` error that
names the native.

Deliberately missing: pipes (no way to read a child's output separately), an environment or
working-directory argument, and any way to kill a child. Each needs a handle type and an
ownership story; a half-built one would be worse than none.

### time

`now_millis`, `now_unix`, `format_iso`, `parse_iso`, `format_date`, `format_time`,
`format_month_name`, `weekday`, `diff_millis`, `add_millis`, `days_between`, `is_leap_year`,
`days_in_month`.

An instant is `int64` milliseconds since the Unix epoch. Everything is UTC: there is no local
time zone, because a time zone needs a database that changes several times a year and a wrong
answer would be silent. The representable range is `0000-01-01T00:00:00.000Z` to
`9999-12-31T23:59:59.999Z`, and anything outside it is `time::out_of_range`: an `Err` from the functions that return a
`Result`, and a located `[std]` trap from `format_iso`, `format_date`, `format_time`,
`format_month_name`, `weekday`, `diff_millis`, `days_between` and `is_leap_year`. `parse_iso`
accepts `YYYY-MM-DD` and `YYYY-MM-DDTHH:MM[:SS[.fff]]`, with `Z`, a `±HH:MM` offset or no zone
(which means UTC), and validates the calendar date. `days_between(a, b)` is
`floor((a - b) / one day)`.

```ruu
fn stamp(text: string) -> Result<int64> {
  let t = time::parse_iso(text)?;
  return core::ok(t);
}

fn main() {
  match stamp("2026-11-28T10:14:00Z") {
    Ok(t) => { print(time::format_date(t) + " is a " + time::weekday(t)); }
    Err(e) => { print(e.code); }
  }
  match stamp("2023-02-29") {
    Ok(t) => { print(time::format_iso(t)); }
    Err(e) => { print(e.code); }
  }
  let t: int64 = 1_800_000_000_000;
  print(time::format_iso(t));
  print(time::format_time(t));
  print(time::format_month_name(t));
  print(to_string(time::is_leap_year(2024)));
  print(to_string(time::days_between(t + 86_400_000 * 3, t)));
}
```

```text
2026-11-28 is a Saturday
time::bad_format
2027-01-15T08:00:00.000Z
08:00:00
Jan
true
3
```

### json

`parse`, `stringify`, `stringify_pretty`, `kind`, `null`, `bool`, `int`, `float`, `str`, `arr`,
`obj`, `as_int`, `as_float`, `as_string`, `as_bool`, `array_len`, `object_len`, `object_keys`,
`get`, `at`, `is_null`.

The tree is `enum JsonValue { Null, Bool(bool), Int(int64), Float(float64), Str(string),
Arr(JsonArray), Obj(JsonObject) }` with `struct JsonArray { items: Vec<JsonValue> }` and
`struct JsonObject { keys: Vec<string>, vals: Vec<JsonValue> }`. Parsing is strict RFC 8259: no
comments, no trailing commas, no `NaN`, no single quotes, no leading zeros, and duplicate keys
are refused. An integer that does not fit `int64` is an error, not a rounded value, and nesting
deeper than 200 levels is refused. `get` and `at` return `?JsonValue`; the `as_*` functions
return `Result`.

Money needs exact numbers. A number with a fraction or exponent is a `Float`, but when the
float64 would lose something (a trailing zero as in `79.50`, or more digits than a double holds) the
parser also keeps the source text and prints it back unchanged, so `json::as_decimal(v) -> Result<decimal>` reads `79.93` exactly
(`1.5e2` is `150`, an `Int` is a scale-0 decimal, a result needing more than 38 fractional
digits is an `Err` with `json::bad_decimal`, a non-number is `json::wrong_type`).
`json::decimal(d: decimal) -> JsonValue` builds a number that prints as the decimal's exact
text, `79.50` stays `79.50`. `match` on `Float(x)` still sees only the float64. All of this runs on the interpreter and the
js backend, and it lowers on llvm and wasm too: the json module is wired there
(`conformance/programs/dec_bigjson.ruu` reads a digit string wider than 128 bits through
`json::as_decimal` and builds on all three compiled backends in the recorded matrix).

A JSON string in Ruu source needs `{{` and `}}` for its braces, because `{` starts an
interpolation hole (section 1).

```ruu
fn roundtrip(raw: string) -> Result<string> {
  match json::parse(raw) {
    Err(e) => { return core::err(e.code, e.message); }
    Ok(v) => {
      print(json::kind(core::clone(&v)));
      let n = json::get(core::clone(&v), "n") ?? json::null();
      match json::as_int(n) {
        Ok(i) => { print("n = " + to_string(i)); }
        Err(bad) => { print(bad.code); }
      }
      return json::stringify(v);
    }
  }
}

fn main() {
  match roundtrip("{{\"n\": 3, \"ok\": true}}") {
    Ok(text) => { print(text); }
    Err(e) => { print(e.code); }
  }
  match roundtrip("{{oops") {
    Ok(text) => { print(text); }
    Err(e) => { print(e.code + ": " + e.message); }
  }
}
```

```text
object
n = 3
{"n":3,"ok":true}
json::bad_value: expected a string key at offset 1
```

### binary

`len`, `get`, `slice`, `concat`, `repeat`, `zero`, `copy`, `from_utf8`, `to_utf8`, `hex_encode`,
`hex_decode`, `base64_encode`, `base64_decode`, `xor`, `compare`, `equal_ct`, `u32_be`,
`u32_from_be`, `u64_be`, `u64_from_be`.

Hex and base64 are written by hand, not delegated to the host. `to_utf8` is strict: invalid
bytes are `Err('binary::bad_utf8')`, never U+FFFD, and `from_utf8` refuses text with an unpaired
surrogate. `base64_decode` accepts only canonical text: padding where the length calls for it
and zero unused bits. `equal_ct` compares in constant time.

```ruu
fn main() {
  let b = binary::from_utf8("hi");
  print(binary::hex_encode(b));
  print(to_string(binary::len(b)));
  print(binary::base64_encode(b));
  match binary::hex_decode("6869") {
    Ok(back) => { print(to_string(back == b)); }
    Err(e) => { print(e.code); }
  }
  match binary::to_utf8(b) {
    Ok(s) => { print(s); }
    Err(e) => { print(e.code); }
  }
  print(binary::hex_encode(binary::u32_be(66051)));
}
```

```text
6869
2
aGk=
true
hi
00010203
```

### testing

`eq_int`, `eq_string`, `eq_bool`, `eq_bytes`, `eq_decimal`, `eq`, `check`, `fail`, `describe`,
`passed`, `require`.

The `eq_*` forms take `(actual, expected, label)` and `check` takes `(condition, label)`; all of
them return `Result<()>` with code `test::failed`, so a program can collect failures and print a
report. `testing::eq(actual, expected, label)` compares any two values structurally (the same rules as
`core::equal`: a NaN is never equal, a secret is never equal, values of different kinds are not equal) and
fails with both values in the message: a string in quotes, bytes as `0x` and hex, a float as its shortest
text, a decimal as text, and a struct, enum, tuple, array or Vec the way `to_string` writes it. Comparing
functions is a compile error. `describe` turns one of those results into text. `require` traps instead, which is what
`ruu test` reports as the failure of one test.

```ruu
fn main() {
  let a = testing::eq_int(2 + 2, 4, "sum");
  let b = testing::eq_string("ruu", "rust", "name");
  let c = testing::check(1 > 2, "one is greater than two");
  print(testing::describe(a));
  print(testing::describe(b));
  print(testing::describe(c));
  print(to_string(testing::passed(a)));
  print(to_string(testing::passed(b)));
  print(testing::describe(testing::fail("not implemented")));
}
```

```text
ok
test::failed: name: expected "rust", found "ruu"
test::failed: one is greater than two: condition is false
true
false
test::failed: not implemented
```

### crypto

The `crypto::` names are in section 14, and `Vec<T>` is in section 2. `crypto::argon2id` runs on
the interpreter and on the `js` backend, and `tests/backend-js-argon2.test.js` compares the two
digests, so a program that hashes a password gives the same tag either way.

## 16. The command line

`ruu` has eleven commands. Every one of them works; anything else prints the usage and exits 2.

| Command | What it does |
|---|---|
| `ruu check <file>` | type check and ownership check; prints diagnostics to stderr, exits 1 on an error |
| `ruu run <file>` | check, lower to IR, optimize, then interpret |
| `ruu test <file>` | run every `fn test_*()` and print `ok`/`FAIL` per test plus `N passed, M failed` |
| `ruu build <file> --backend=<id> --out=<dir>` | compile to a backend's artifact (default backend `js`, default out `build`) |
| `ruu add <source>` | add a dependency, vendor it into `deps/`, and write `ruu.json` and `ruu.lock` |
| `ruu backends` | list the backends, what each produces and whether it can run here |
| `ruu fmt <file> [--check]` | re-indent and trim whitespace in place, or report with `--check` |
| `ruu audit <file>` | security and ownership findings; exits 1 only when a finding is an error |
| `ruu clean [--quiet]` | remove `build/` in the current directory |
| `ruu lsp` | run the language server on stdin and stdout |
| `ruu site build <dir>` / `ruu site serve <dir>` | build a static site from a Ruu project, or serve it with reload |

Flags: `--emit-ir` prints the optimized IR before running, `--emit-ir=raw` prints it before
optimization and stops, `--backend=<id>`, `--out=<dir>`, `--check` (fmt only), `--quiet` (clean
only), `--net-allow=<host[,host]>` and `--cap=<env[,args]>` (run, test and build), `--fs-root=<dir>` and `--fs-open` (run, test and build), `--` (run and test: everything after it
is the program's `os::args()`), `--target=<t>` and
`--jni-class=<a.b.C>` (llvm and wasm builds; `--backend=js --target=html` writes a one-file page that
runs in a browser, see docs/BACKENDS.md), `--registry=<url>`, `--rev=<rev>` and
`--name=<name>` (`add` only), and `--version` or `-v`.

```console
$ cat hello.ruu
fn greet(name: string) -> string {
  return "hello, " + name;
}

fn test_greet() {
  assert greet("world") == "hello, world", "greeting";
}

fn test_fails() {
  assert greet("world") == "hi", "greeting changed";
}

fn main() {
  print(greet("Ruu"));
}

$ ruu run hello.ruu
hello, Ruu

$ ruu check hello.ruu
$ echo $?
0

$ ruu test hello.ruu
ok   test_greet
FAIL test_fails  10:3: [contract] assert failed: greeting changed
1 passed, 1 failed
$ echo $?
1
```

`ruu check` prints nothing when the program is clean and one line per diagnostic when it is not,
in the form `file:line:col: severity[code]: message`. Warnings are printed and do not change the
exit code.

```console
$ cat shadow.ruu
fn main() {
  let x = 1;
  let x = 2;
  print(to_string(x));
}

$ ruu check shadow.ruu
shadow.ruu:3:3: error[E0102]: 'x' is already declared in this scope
   |
 3 |   let x = 2;
   |   ^
$ echo $?
1
```

`check` and `run` print the path as they resolved it, so a relative argument appears as an
absolute path in the diagnostic; the position, the code and the message are what matter.

A file with no `main` still passes `check`, which only type-checks it, and is refused by both
`run` and `build` with exit code 1 and the path exactly as you typed it:

```console
$ cat helper.ruu
fn helper() -> int32 { return 1; }

$ ruu check helper.ruu
$ echo $?
0

$ ruu run helper.ruu
helper.ruu: error[E-MAIN]: program has no 'main' function
  a program needs fn main() before it can be run or built
$ echo $?
1
```

`ruu build` writes the artifact and says what it wrote and how to run it. The `js` artifact is a
`program.mjs` plus a `ruu-runtime.mjs` that needs nothing but node.

```console
$ ruu build hello.ruu --backend=js --out=build
wrote build/program.mjs
wrote build/ruu-runtime.mjs
program.mjs imports ./ruu-runtime.mjs from the same directory
run it with: node build/program.mjs

$ node build/program.mjs
hello, Ruu
```

`ruu backends` reports what can run here. On a machine without zig the native and wasm backends
are listed and marked unavailable, with the reason:

```console
$ ruu backends
interpreted  works              ready
             target: the IR, executed in this process
             Interprets the optimized IR. Covers every construct the front end accepts.
js           works              ready
             target: a standalone JavaScript program for node
             Compiles to JavaScript you can run with node, for a documented subset of the language.
llvm         works              unavailable: zig cc not found (set RUU_ZIG, put zig on the PATH, or see docs/BACKENDS.md for the download)
             target: a native executable for this machine, through LLVM IR and zig cc
             Compiles to LLVM IR and links a native binary with zig cc, for a documented subset of the language.
wasm         works              unavailable: zig cc not found (set RUU_ZIG, put zig on the PATH, or see docs/BACKENDS.md for the download)
             target: a WebAssembly module (wasm32-wasi) plus a node harness that runs it
             Compiles to WebAssembly through the llvm backend's lowering; runs on node:wasi.
```

`ruu build --backend=llvm` on that machine refuses before compiling anything, with exit 1:

```console
$ ruu build hello.ruu --backend=llvm --out=build2
ruu build: backend 'llvm' is not available here: zig cc not found (set RUU_ZIG, put zig on the PATH, or see docs/BACKENDS.md for the download)
```

`ruu audit` reports findings on stderr and a summary on stdout. `E-A100` is informational, `E-A103`
and `E-A105` are warnings, and only an error-severity finding changes the exit code.

```console
$ cat audit_me.ruu
fn main() {
  let big: int64 = 300;
  let small = big as int8;
  unsafe {
    print(to_string(small));
  }
  assert true;
}

$ ruu audit audit_me.ruu
audit_me.ruu:3:19: warning[E-A103]: casting int64 to int8 narrows: a value that does not fit traps at run time
audit_me.ruu:4:3: info[E-A100]: unsafe block: the checks this block bypasses are the author's responsibility
audit_me.ruu:7:3: warning[E-A105]: assert on a constant condition is either always true or never reached
3 finding(s), 0 error(s)
$ echo $?
0
```

`ruu fmt` rewrites the file in place and `--check` only reports, exiting 1 with
`<file>: not formatted` when the file would change. What it decides is whitespace only: it
re-indents every line from the brace nesting, two spaces per level, trims trailing spaces,
collapses runs of blank lines and ends the file with one newline. It never re-spaces an
expression, so `let x=1;` stays `let x=1;`. `ruu clean` removes `build/`:

```console
$ ruu fmt hello.ruu --check
$ echo $?
0
$ ruu clean
removed build
```

`--emit-ir` prints the optimized IR above the program's own output, which is the quickest way to
see what the optimizer did:

```console
$ ruu run hello.ruu --emit-ir
; ruu ir
fn greet(name: string)
  {
    return ("hello, " + name)
  }
...
hello, Ruu
```

### What each backend refuses

The interpreter is the reference and covers everything the checker accepts. A backend that
cannot compile a construct refuses with a located `E-BACKEND` naming the node and the reason; it
never compiles something it cannot represent. A match guard that reads pattern bindings used to
be the one refusal a program met on `js`; it compiles now (section 6). What `js` still refuses is
a construct it has no lowering for, such as a range used as a value rather than in a `for`
(`a range is only supported directly in a for loop`).

A `|` pattern whose alternatives bind names compiles on every backend. The checker requires each
alternative to bind the same names at the same types and reports `error[E0102]` otherwise.

Trait objects, `?` in the positions section 12 shows, contracts with `old()`,
`crypto::argon2id` and the whole `std/` surface compile on `js` in this tree, and every program
in this reference was run through it. Closures compile too, including a capture of a `let`-bound
local (section 9). The remaining refusals are the ones its own header lists: a construct it has
no lowering for is refused by name rather than approximated.

The `llvm` backend covers nearly the same language, documented in `docs/BACKENDS.md`: integers
up to 128 bits, floats, `Vec` through its native methods, references, optional types with `??`
and `?` on an optional, methods and `impl` blocks including `&mut self` methods and `?.` method
calls, closures, `?` on a `Result`, trait objects by value and by reference, contracts and the
std natives that file lists; the exact list of what is still refused is there too. On this tree
the backend's code generator lowers every program the conformance matrix records - the 18 in
`examples/` and 213 of the 224 in `conformance/programs/` - with no refusal, which was checked
without zig. It is also the one
backend that needs a toolchain: with zig installed, `conformance/programs/28_methods_mut_self.ruu`
(methods, `&mut self`, chained calls) builds and prints exactly what `ruu run` prints on both
`llvm` and `wasm`, and so does a `?.` method-call probe with a `none` receiver; without zig,
`ruu backends` is the honest answer to whether it can run where you are.

## 17. Packages

A package is a directory with a `ruu.json`: `name`, `version`, `entry` (the file `import
<name>;` resolves to) and `dependencies`. Versions are exact `major.minor.patch`; there are no
ranges and no `latest`, and `^1.0.0` is refused rather than guessed at. A dependency is a
`path`, a `git` repository at an exact `rev` (a branch name is refused, because a branch moves),
or a `registry` tree fetched over HTTP. `ruu add` resolves the whole graph, vendors every package
into `deps/`, and only then writes `ruu.json` and `ruu.lock`; a failed resolve writes nothing.

`deps/` is generated output and is rewritten on every `add`. `ruu.lock` records the exact version,
the source and a `sha256` integrity of each package, so the same tree is rebuilt from the same
inputs. A program inside a package resolves `import` through `deps/`; a program outside one
resolves `import` against its own directory, as section 13 describes.

Here is a real `add` of a path dependency, run in an empty package called `app`:

```console
$ cat ../util/ruu.json
{
  "name": "util",
  "version": "1.0.0",
  "entry": "lib.ruu",
  "dependencies": {}
}

$ cat ../util/lib.ruu
pub fn double(x: int64) -> int64 { return x * 2; }

$ cat ruu.json
{
  "name": "app",
  "version": "0.1.0",
  "entry": "app.ruu",
  "dependencies": {}
}

$ ruu add ../util
added util@1.0.0 -> deps/util
wrote ruu.json and ruu.lock (1 package in the graph)

$ cat ruu.json
{
  "name": "app",
  "version": "0.1.0",
  "entry": "app.ruu",
  "dependencies": {
    "util": {
      "path": "../util"
    }
  }
}

$ cat app.ruu
import util;

fn main() {
  print(to_string(util::double(21)));
}

$ ruu run app.ruu
42
```

`ruu.lock` for that tree (`resolved` is the absolute path of the dependency on this machine,
shown here as `/path/to/util`):

```json
{
  "lockfileVersion": 1,
  "root": { "util": "1.0.0" },
  "packages": {
    "util": {
      "version": "1.0.0",
      "source": { "kind": "path", "path": "../util", "resolved": "/path/to/util" },
      "entry": "lib.ruu",
      "integrity": "sha256-b07292d58229075ed4b906179a45926b0be3ccafce2ca79893e2d8963ce67dec",
      "dependencies": {}
    }
  }
}
```

An `import` inside a package is an excerpt, not a program on its own, so it is shown as a
fragment:

```ruu fragment
import util;
```

### What the package manager does not do

`docs/PACKAGES.md` is the full description, including the registry protocol and the refusal
codes, and its last section states the limits as plainly as the rest. The ones a user meets:

- **Exact versions only.** There are no ranges, no `latest` and no "newest version that fits";
  `^1.0.0` is refused rather than guessed at. There is one version per name, and a disagreement
  is `E-PKG-0004`, naming every requirement that took part; nothing is upgraded, downgraded or
  nearest-matched to make a graph fit.
- **No `ruu update`.** Changing a version means editing the exact version in the source and
  running `ruu add` again. `ruu --help` lists `check`, `run`, `test`, `build`, `add`,
  `backends`, `fmt`, `audit` and `clean`, and no update or install command.
- **No private-registry authentication, no registry search, no publishing.** A `registry`
  dependency is a plain HTTP tree fetched by name and exact version.
- **No binary artifacts.** A package ships its source tree.
- **A git or registry package cannot depend on a local `path`** (`E-PKG-0013`): only its own
  tree is fetched, so there is no neighbouring directory for it to point at.
- **No `ruu install`.** Restoring `deps/` from the lock is part of `build` and `run`, so a
  separate install step would only repeat it.
- **A `path` dependency records an absolute directory.** `source.resolved` in the lock is where
  the path resolved on the machine that ran `add`, which is why the example above shows
  `/path/to/util`: a lock for a path dependency is not portable to another checkout.

## 18. Where the other documents are wrong

These four were read before this reference was written. Everything above follows them except
where the tree disagreed, and each of those places is listed here.

**`docs/TUTORIAL.md` section 1** says "There is no string interpolation: what looks like `{n}`
inside a string is the two characters `{` and `n`." That is false in this tree: the lexer builds
`{expr}` holes and the parser turns them into an interpolation node, `"n is {n}"` prints
`n is 7`, and `{{`/`}}` write a literal brace. Section 1 of this reference documents what the
compiler does. The tutorial's own example never uses a hole, so its output is still correct.

**`docs/TYPES.md`** promises E0306 "when `result` is used outside `ensure`". There is no E0306 in
the checker: `result` outside an `ensure` clause is an unknown name (E0100), which section 11
shows. The same file says `money / money` is allowed. It is not: `/` on `money` is E0211, exactly
like `decimal`, and the message asks for `div_round(a, b, scale, mode)`. The same paragraph
already says "`/` is an error (E0211)", so the document contradicts itself and the checker
agrees with the first half.

**`docs/GRAMMAR.md`** lists the literal forms without string interpolation and without the `d`
suffix on decimals, although both are in the lexer and both are documented above. Its pattern
production also omits guards (`pattern if expr`), which the parser accepts.

**`docs/STDLIB.md`** said `collections::` covered sorting and slicing only "once it is wired
in". It is wired in: `collections::sort_int` and `collections::slice` are callable from Ruu
today, as the example in section 15 shows. The same file said map and filter existed nowhere in
this tree "because the last two need closures"; both are now `collections::map` and
`collections::filter` (section 15). `Vec` itself still has no `map` or `filter` method.

**`docs/BACKENDS.md`** used to say the `js` backend "refuses closures, `?`, trait objects,
contracts and the crypto natives". Four of those five work everywhere on `js` in this tree:
section 12's `?`, section 7's trait objects, section 11's contracts with `old()` and section
14's crypto natives all build and print the same thing through `ruu build --backend=js`.
Closures work, including a capture of a `let`-bound local (section 9). The match guard in
section 6, which `js` once refused, compiles there now. Its `llvm` and `wasm` sections were not exercised by
this reference, because zig was not installed where it was written; they are checked against
`npm run conformance` and that file's own cross-target table instead.

## 19. Defects found while writing this reference

These are real and reproducible in this tree. They are listed because a reference that hid them
would be describing a language that does not exist yet.

1. **`llvm` and `wasm` are not exercised by this page.** `docs/BACKENDS.md` documents them as
   covering nearly the whole language, and refusing the shapes listed under "What it refuses"
   there (for example a `Vec` of `int128`). Without zig neither can be built, so the page's
   programs were not run through them; their code generator does lower every program in
   `examples/` and `conformance/programs/`, and `conformance/programs/28_methods_mut_self.ruu`
   and a `?.` method-call probe were built with zig and matched `ruu run` on both backends.

Seven defects that an earlier revision of this page listed are fixed in this tree, and the
sections above now rely on the fixed behaviour: the `js` backend used to crash on a match guard
that reads pattern bindings and now compiles it (section 6);
`core::type_name` used to answer `int64`, `float64` and `Vec` on `js` and now agrees with the
interpreter (section 15); a shared borrow of a `Vec` used to survive a `push`, which is now
E0705 like the struct field case (section 10); a reference to a local could be returned from a
function, which is now `error[E0703]`; and `core::is_none` disagreed between backends when it
was given a reference, which `tests/round9_semantics.test.js` now checks for parity; `?.` used
to reach fields only, so `p?.get()` was `error[E0208]: struct 'P' has no field 'get'`, where it
now calls the method (section 2); and `js` used to refuse a closure that captured a
`let`-bound local (section 9).
