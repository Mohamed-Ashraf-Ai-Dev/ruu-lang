# Ruu type rules (as implemented by the checker)

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

- Primitive types: int8..int128, uint8..uint128, float32, float64, decimal, money, bool,
  string, bytes, secret, timestamp, secure_id, proof, verified.
  `proof` and `verified` are opaque: they can be declared, passed and returned, nothing more.
  Their dataflow rules arrive with the security stage.
- Composite types: `?T`, `&T`, `&mut T`, `[T]`, `[T; N]`, tuples, function types, structs,
  enums, `Vec<T>` and user generics.
- No implicit numeric conversions. Use `as`. Float to decimal is rejected on purpose.
- Integer literals adopt the expected type and are range-checked at compile time
  (`let a: int8 = 128;` is E0210). Arithmetic on non-literal values is checked at run time by
  the interpreter, which traps with `[overflow]` instead of wrapping.
- `decimal` and `money`: `+ - *` are exact. `/` is an error (E0211) on both; use
  `div_round(a, b, scale, mode)` and name the rounding rule. money + money and money * decimal
  are allowed; money + decimal and decimal / money are E0201.
- `secret` cannot be compared with `==` (E0301) or converted with `as` (E0303). Compare with
  `crypto::secret_eq`, which is constant-time.
- Array indices must be unsigned; literal indices are bounds-checked statically (E0218).
  Run-time indices are bounds-checked by the interpreter (`[bounds]`).
- `match` must be exhaustive for enums and bool; other types need a `_` arm (E0213).
- `old()` is valid only inside `ensure` (E0305).
- Contracts: `require` runs before the body, `ensure` after it with `result` bound to the
  return value; anywhere else `result` is not a name in scope (E0100, not the E0306 an earlier
  version of this file promised). A failed contract traps with `[contract]`. Struct
  `invariant`s are checked when a struct literal is built and after every field assignment.
- A struct field may declare a default, `pub radius: int32 = 12`, and a literal may omit that
  field; the default is a constant literal the declaration supplies (E0236 otherwise), and a
  generic struct cannot declare one (E0237).
- `shield let` / `shield var` bind a `secret` the checker will not let you copy (E0311,
  E0312, E0313); see docs/STDLIB.md.
- `import lib.util;` is resolved by the module loader before the checker runs, so a module's
  `pub` items are ordinary names afterwards (docs/ARCHITECTURE.md). A program that is checked
  without the loader, as some unit tests do, sees warning W0001 instead.

## Checked examples for the rules above

The money arithmetic that is allowed:

```ruu
fn main() {
  let a: money = 10.50d;
  let b: money = 2.25d;
  let d: decimal = 2.0d;
  print(to_string(a + b));
  print(to_string(a * d));
}
```

```text
12.75
21.000
```

Division on `money`, refused by the checker:

```ruu-fail
fn bad_divide(a: money, b: money) -> money {
  return a / b;
}

fn main() {
  print(to_string(bad_divide(10.00d, 4.00d)));
}
// refused: E0211, '/' on money needs an explicit rounding rule
```

```text
2:12: error[E0211]: '/' on money needs an explicit rounding rule; use div_round(a, b, scale, mode)
   |
 2 |   return a / b;
   |            ^
```

`result` is a name only inside `ensure`, so this contract runs:

```ruu
fn withdraw(balance: int64, amount: int64) -> int64
  require amount > 0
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

and the same name outside an `ensure` clause is not:

```ruu-fail
fn bonus(base: int32) -> int32 {
  return result;
}

fn main() {
  print(to_string(bonus(1)));
}
// refused: E0100, 'result' is not a name outside an ensure clause
```

```text
2:10: error[E0100]: unknown name 'result'; define it with `fn result(...)`, import the module that provides it, or check the spelling
   |
 2 |   return result;
   |          ^
```

## Ownership and borrowing (E07xx)

Checked after types, on the same program, before anything runs:

| Code | Reported for |
|---|---|
| E0700 | using or borrowing a place that was moved |
| E0701 | moving the same place twice, or moving a part of it twice |
| E0702 | reading, writing or moving a place while it is borrowed (including two mutable borrows) |
| E0703 | returning a reference to a local, or to a field of one |
| E0704 | moving out of a borrowed place |
| E0705 | assigning to a place while it is borrowed |

Plain data copies, so nothing is moved: assigning an `int32`, a `bool` or another copy type
leaves the source usable. A borrow ends at the last use of the reference, so a temporary
borrow lasts one statement. A move inside a branch is visible after the branch; a move inside
a loop body does not escape the loop. Formatting builtins (`print`, `to_string`) read their
argument and never consume it.

## Supported beyond the type rules

- Closures, as values with a function type (`fn(int32) -> int32`), with captures by reference.
- `?` on an optional (`?T`) and on a `Result`, and `?.` on an optional field or method call.
- Generic methods, generic `impl` blocks, default trait methods, and trait objects
  (`&dyn Trait`, `&mut dyn Trait`).
- Modules and imports.

## Reported as E0900 (not supported, never silently accepted)

Generic traits, and async features outside the int64 gate. Inside the gate - `async fn` with
int64 parameters and result, `async fn main()`, `await` as a `let` initializer, a return value
or a statement, and structured int64 tasks - the checker accepts the program and the
interpreter and js backends run it (docs/CONCURRENCY.md). Outside it the diagnostic is E0800,
for example `async fn f() -> int32` ("async gate requires int64 parameters/results, unit main
and no contracts") or `await` in a function that is not `async`. Anything else the checker has
no rule for is reported E0900 rather than guessed, so a program cannot pass by accident. Two
keywords, `seal` and `rule`, are refused by the parser with E0400 before the checker sees
them.
