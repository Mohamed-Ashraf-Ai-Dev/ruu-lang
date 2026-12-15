# Syntax reference

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

Every surface form the parser accepts, one row each: what it looks like, what it means, and where the
normative rule lives. This page is a lookup table, not a tutorial: `docs/TUTORIAL.md` teaches,
`docs/GRAMMAR.md` is the grammar productions, `docs/SPEC.md` is the normative text. Each program
below is compiled and run by `tests/docs_examples.test.js`, and the text under it is what it printed.

## Items

| Form | Meaning |
|---|---|
| `fn name(a: T, b: U) -> R { }` | a function; `-> R` may be omitted for unit |
| `fn name(&self)`, `fn name(&mut self)`, `fn name(mut self)` | a method inside an `impl` |
| `async fn name(n: int64) -> int64` | the int64 async gate (SPEC §9.4) |
| `extern "C" fn name(a: int32) -> int32;` | a C function, linked with `--link` (SPEC §10) |
| `extern "js" fn name(a: int32);` | a host function (SPEC §10.6) |
| `pub fn`, `pub struct`, `pub const`, `pub var` | visible to other modules (SPEC §7.4) |
| `struct Name { f: T, invariant expr }` | a struct, with an invariant checked at construction and after each field write |
| `enum Name { A, B(int64), C(string, int64) }` | an enum; variants carry payloads |
| `trait Name { fn m(&self) -> T; }` | a trait; a method may have a default body |
| `impl Name { fn m(&self) { } }` | inherent methods for a struct, enum or primitive |
| `impl Trait for Name { fn m(&self) { } }` | a trait implementation |
| `const NAME: T = expr;` | a compile-time constant |
| `var NAME: T = expr;` | a module variable (docs/MODULE_VARS.md) |
| `type A = B;` | a type alias |
| `module path;` / `import path;` / `import path as name;` | module declaration and import (SPEC §7) |

```ruu
pub const LIMIT: int64 = 10;

pub struct Boxed { n: int64, invariant n >= 0 }

pub enum Mode { Off, On(int64) }

pub trait Label { fn label(&self) -> string; }

impl Label for Boxed {
  fn label(&self) -> string { return "boxed"; }
}

impl Boxed {
  fn get(&self) -> int64 { return self.n; }
}

var counter: int64 = 0;

type Count = int64;

fn add(a: int64, b: int64) -> int64
  require a >= 0
  ensure result >= a
{
  counter = counter + 1;
  return a + b;
}

fn main() {
  let b = Boxed { n: 3 };
  print(b.label());
  print(to_string(b.get()));
  print(to_string(add(2, 3)));
  let m = Mode::On(7);
  match m {
    Mode::On(v) => { print("on {v}"); }
    Mode::Off => { print("off"); }
  }
  print(to_string(LIMIT));
  let c: Count = 5;
  print(to_string(c));
  print(to_string(counter));
}
```

```text
boxed
3
5
on 7
10
5
1
```

## Statements

| Form | Meaning |
|---|---|
| `let x = expr;` / `let x: T = expr;` | a binding; the initialiser is required (`E0203`) |
| `var x: T = expr;` | a mutable local |
| `x = expr;` | assignment to a place |
| `return expr;` / `return;` | return |
| `if cond { } else { }` | a statement or an expression |
| `while cond { }` | a loop |
| `loop { }` | an endless loop, left with `break` |
| `for i in 0..n { }` / `for v in expr { }` | a range or an iterable |
| `break;` / `continue;` | leave or continue the innermost loop |
| `assert cond;` / `assert cond, "message";` | checked in every build mode; a false condition traps `[contract]` |
| `verify cond;` | the same, with "verify" in the trap message |
| `unsafe { }` | required around `extern "C"` and `ffi::` calls |
| `atomic { }` | a rollback transaction in one execution context; its value is the block's value |
| `{ }` | a block, whose value is its last expression when used as one |

```ruu
fn main() {
  let a: int64 = 1;
  var b: int64 = 2;
  b = b + a;
  let c = if b > 0 { 10 } else { 20 };
  print(to_string(c));
  while b < 5 { b = b + 1; }
  loop {
    b = b + 1;
    if b > 6 { break; }
    continue;
  }
  for i in 1..3 { print(to_string(i)); }
  for v in [10, 20] { print(to_string(v)); }
  assert b > 0;
  verify b > 0;
  let r = unsafe { a + 1 };
  let t = atomic { b = 99; b };
  print(to_string(r));
  print(to_string(t));
  print(to_string(b));
}
```

```text
10
1
2
10
20
2
99
99
```

## Expressions

| Form | Meaning |
|---|---|
| `a + b`, `a - b`, `a * b`, `a / b`, `a % b` | checked arithmetic; `[overflow]`, `[divzero]` |
| `a == b`, `a != b`, `a < b`, `a <= b`, `a > b`, `a >= b` | comparison; not on `secret` (`E0301`) |
| `a && b`, `a \|\| b`, `!a` | logical operators, short-circuiting |
| `a & b`, `a \| b`, `a ^ b`, `a << n`, `a >> n` | bitwise and shifts |
| `a ?? b` | the fallback for `none` |
| `x as T` | the only conversion (SPEC §3.3) |
| `f(a, b)`, `x.m(a)`, `T::assoc(a)` | call forms |
| `x.f`, `x?.f`, `x.m()?.n` | field, optional field, chained optional call |
| `arr[i]` | index, bounds-checked |
| `(a, b)` | a tuple, read with `.0`, `.1` |
| `[a, b, c]` | a fixed array |
| `Vec::from([a, b])`, `Vec::new()` | a `Vec<T>` |
| `Name { f: expr }` | a struct literal |
| `Name::Variant(expr)` | an enum variant |
| `\|a: T\| expr` | a closure; captures by reference |
| `if c { a } else { b }` | a conditional expression |
| `match v { p => expr, _ => expr }` | a match expression |
| `"text {expr} {{braces}}"` | a string with holes; `{{` and `}}` are literal braces |
| `f(x)?` | propagate `none` or `Err` to the caller |

```ruu
struct P { x: int32, y: int32 }

fn half(x: int32) -> ?int32 {
  if x % 2 != 0 { return none; }
  return x / 2;
}

fn main() {
  let p = P { x: 1, y: 2 };
  let q = (1, "two");
  let arr = [1, 2, 3];
  let f = |a: int32| a * 2;
  print(to_string(p.x + q.0 + arr[1] + f(3)));
  print(to_string(half(8) ?? -1));
  print(to_string(half(3) ?? -1));
  print(to_string(1 as int64 + 2));
  print(to_string(if 1 < 2 { 1 } else { 0 }));
  let s = match 3 { 1 => "one", 2 => "two", _ => "many" };
  print(s);
  print("hole {p.y} and {{braces}}");
}
```

```text
10
4
-1
3
1
many
hole 2 and {braces}
```

## Patterns

| Form | Matches |
|---|---|
| `_` | anything, binding nothing |
| `name` | anything, binding it |
| `1`, `"text"`, `true`, `none` | that literal |
| `1..9` | a range |
| `Name::Variant` / `Name::Variant(a, b)` | an enum variant and its payload |
| `(a, b)` | a tuple |
| `some(v)` / `none` | an optional |
| `p1 \| p2` | either pattern |
| `pattern if expr` | the pattern, plus a guard evaluated after it matches |

```ruu
enum Shape { Circle(int64), Square(int64), Dot }

fn area(s: Shape) -> int64 {
  match s {
    Shape::Circle(r) if r > 10 => { return 100; }
    Shape::Circle(r) => { return r; }
    Shape::Square(r) => { return r * r; }
    Shape::Dot => { return 0; }
  }
}

fn main() {
  let t = (1, 2);
  match t {
    (a, b) => { print(to_string(a + b)); }
  }
  let o: ?int64 = none;
  match o {
    none => { print("none"); }
    some(v) => { print(to_string(v)); }
  }
  print(to_string(area(Shape::Circle(4))));
}
```

```text
3
none
4
```

## Types

| Form | Type |
|---|---|
| `int8`..`int128`, `uint8`..`uint128`, `float32`, `float64` | numbers (SPEC §3.1) |
| `bool`, `string`, `bytes`, `decimal`, `money`, `timestamp`, `secret` | the other primitives |
| `?T` | an optional |
| `&T`, `&mut T` | a reference |
| `[T]`, `[T; N]` | an array, a fixed array |
| `(A, B)` | a tuple |
| `fn(A) -> B` | a function value |
| `Vec<T>` | a growable vector |
| `Name`, `Name<T>` | a struct, enum or generic type |
| `&dyn Trait`, `&mut dyn Trait` | a trait object |

## Declarations and clauses

| Form | Where |
|---|---|
| `require expr` | before a function body |
| `ensure expr` | after a function body; `result` and `old(expr)` are available here |
| `invariant expr` | inside a struct, after the fields |
| `pub` | before an item |
| `async`, `await expr` | the int64 async gate |
| `shield let`, `shield var` | bind a `secret` the checker will not copy |

```ruu
async fn double(n: int64) -> int64 { return n * 2; }

async fn main() {
  let a = await double(21);
  print(to_string(a));
}
```

```text
42
```

## Parsed and refused

| Form | What happens |
|---|---|
| `seal` | `E0400`: "expected a declaration, found 'seal' ('seal' is reserved for later and has no meaning yet)" |
| `ref`, `where`, `@`, `#`, `...` | reserved tokens; `E0400` where a name or a token is expected |
| `trait Name<T>` | `E0900`: "generic traits is not supported by the checker yet" |
| `async fn f() -> int32` | `E0800`: "async gate requires int64 parameters/results, unit main and no contracts" |
| `a / b` on `decimal` or `money` | `E0211`: "'/' on decimal needs an explicit rounding rule; use div_round(a, b, scale, mode)" |
| `x as decimal` from `float64` | `E0207`: "cannot convert float64 to decimal (a float cannot become an exact decimal)" |
| `print(to_string(s))` where `s` is a `secret` | `E0303`: "values containing a 'secret' cannot be converted to a string" |

`docs/ERRORS.md` has every code with the message it is reported with, generated from the compiler.
