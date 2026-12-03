# Learn Ruu in twenty minutes

Every program on this page was run to produce the output shown under it, with the compiler in
this repository. If a block and its output ever disagree, the block is wrong and it is a bug.

Ruu is a small language with four things it takes seriously: values are copied unless you say
otherwise, money is exact, failures are values instead of exceptions, and a program can be run
three ways - interpreted, compiled to JavaScript, or compiled to a native binary.

## 1. Hello

```ruu
fn main() {
  let name = "world";
  let n = 3;
  print("hello " + name);
  print(to_string(n * 7));
}
```

```text
hello world
21
```

`print` takes exactly one string, so numbers go through `to_string`. A string can also carry
`{...}` holes: the lexer fills each hole with the value of the expression inside, formatted the
way `to_string` formats it, and `{{` and `}}` write a literal brace.

```ruu
fn main() {
  let name = "world";
  let n = 3;
  print("hello {name}, {n} times {n * 2}");
  print("braces {{ and }} stay");
}
```

```text
hello world, 3 times 6
braces { and } stay
```

A hole takes an expression, not a statement, and a string literal inside one is a lexer error
(`unterminated interpolation`), so bind the string to a name first.

`let` binds once. `var` binds a name you intend to change.

## 2. Functions, loops, ranges

```ruu
fn fib(n: int64) -> int64 {
  if n < 2 { return n; }
  return fib(n - 1) + fib(n - 2);
}

fn main() {
  var i: int64 = 0;
  while i < 5 {
    print(to_string(fib(i)));
    i += 1;
  }
  for k in 0..3 {
    print("k=" + to_string(k as int64));
  }
}
```

```text
0
1
1
2
3
k=0
k=1
k=2
```

The last expression of a block is its value, so `fib` could also be written `if n < 2 { n } else
{ fib(n - 1) + fib(n - 2) }`. A range `0..3` is three values, and its element type is `int32`,
which is why the example casts.

## 3. Structs, methods, contracts

```ruu
struct Account {
  owner: string,
  balance: int64,
  invariant balance >= 0
}

impl Account {
  fn deposit(&mut self, amount: int64)
    require amount > 0
    ensure self.balance == old(self.balance) + amount
  {
    self.balance = self.balance + amount;
  }
}

fn main() {
  var a = Account { owner: "Mona", balance: 10 };
  a.deposit(5);
  print(a.owner + ": " + to_string(a.balance));
}
```

```text
Mona: 15
```

`require` and `ensure` sit between the signature and the body. `invariant` is checked on every
change to the struct, and `old(...)` in an `ensure` refers to the value before the call. A
violated contract traps with the file, line and column of the statement that broke it, and
exits 1.

`deposit` needs `&mut self` because it changes the account, so the account has to be declared
`var`.

## 4. Enums and match

```ruu
enum Shape {
  Circle(int64),
  Square(int64),
}

fn area(s: Shape) -> int64 {
  return match s {
    Shape::Circle(r) => 3 * r * r,
    Shape::Square(a) => a * a,
  };
}

fn main() {
  print(to_string(area(Shape::Circle(2))));
  print(to_string(area(Shape::Square(3))));
}
```

```text
12
9
```

`match` is an expression and the checker requires it to be exhaustive: a missing variant is a
compile error, not a runtime surprise.

## 5. Failures are values

```ruu
fn read_number(text: string) -> Result<int64> {
  let n = string::parse_int(text)?;
  return Result::Ok(n * 2);
}

fn main() {
  match read_number("21") {
    Result::Ok(n) => { print("ok " + to_string(n)); }
    Result::Err(e) => { print("error " + core::error_message(e)); }
  }
  match read_number("x") {
    Result::Ok(n) => { print("ok " + to_string(n)); }
    Result::Err(e) => { print("error " + core::error_message(e)); }
  }
}
```

```text
ok 42
error "x" is not an integer
```

`?` unwraps a `Result`, or returns its error from the enclosing function. Nothing throws:
a function that can fail says so in its type, and the caller has to deal with it.

`match` binds `Result::Err(e)` to the error itself, so `e.code` and `e.message` are fields, and
`core::error_code` / `core::error_message` accept either the error or the whole `Result`.

`Option` works the same way: `?int64` is an optional, `?.` reads a field of one or calls a
method on it, and `??` supplies a fallback.

## 6. Collections

```ruu
fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(3);
  v.push(7);
  v.push(11);
  var total: int64 = 0;
  for x in &v {
    total += x;
  }
  print("count " + to_string(v.len()) + ", total " + to_string(total));
}
```

```text
count 3, total 21
```

`&v` borrows the vector for the loop; `for x in v` would move it and the `v.len()` afterwards
would be a compile error. That is the ownership check doing its job, not a quirk.

## 7. Traits and dispatch

```ruu
trait Named {
  fn name(&self) -> string;
}

struct Cat { label: string }
struct Dog { label: string }

impl Named for Cat {
  fn name(&self) -> string { return "cat " + self.label; }
}

impl Named for Dog {
  fn name(&self) -> string { return "dog " + self.label; }
}

fn describe(animal: &dyn Named) -> string {
  return "a " + animal.name();
}

fn main() {
  let c = Cat { label: "Tom" };
  let d = Dog { label: "Rex" };
  print(describe(&c));
  print(describe(&d));
}
```

```text
a cat Tom
a dog Rex
```

`&dyn Named` is a trait object: one function, two types, dispatch at run time. Without `dyn`,
the same code is monomorphised instead - one copy per concrete type.

## 8. Generics

```ruu
fn largest<T>(a: T, b: T) -> T {
  if a > b { return a; }
  return b;
}

fn main() {
  print(to_string(largest(3, 9)));
  print(largest("apple", "pear"));
}
```

```text
9
pear
```

Generics are monomorphised: `largest::<int32>` and `largest::<string>` are two concrete
functions, each checked on its own. A type argument that cannot do what the body asks is
reported at the instantiation.

## 9. Closures

```ruu
fn apply(xs: &Vec<int64>, f: fn(int64) -> int64) -> Vec<int64> {
  var out: Vec<int64> = Vec::new();
  for x in xs {
    out.push(f(x));
  }
  return out;
}

fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(1);
  v.push(2);
  v.push(3);
  let doubled = apply(&v, |x: int64| x * 2);
  for x in &doubled {
    print(to_string(x));
  }
}
```

```text
2
4
6
```

`|x: int64| x * 2` is a closure. It captures the variables it uses by reference; `move |...|`
copies what it captures at the moment it is created.

## 10. Money is exact

```ruu
fn main() {
  let price = 19.99d;
  let qty = 3;
  let total = price * qty as decimal;
  print(to_string(total));
  print(to_string(total + 0.01d));
}
```

```text
59.97
59.98
```

A decimal literal ends in `d` and is never a float: `19.99d + 0.01d` is exactly `20.00d`, not
the `20.000000000000004` that a binary float produces. Rounding is explicit -
`div_round(a, b, places, mode)` - so an amount never changes because of an implicit one.

## 11. Three ways to run the same program

Interpreted, which is the fastest way to iterate:

```sh
ruu run hello.ruu
```

Compiled to JavaScript, for node:

```sh
ruu build hello.ruu --backend=js --out=build
node build/program.mjs
```

Compiled to a native binary, through LLVM IR and a C toolchain:

```sh
ruu build hello.ruu --backend=llvm --out=build
./build/program
```

`ruu backends` prints which backends can run on this machine and why. The interpreter covers
the whole language. The `js` backend covers most of it. The native backend covers a smaller
subset - integers, strings, control flow, functions, traps - and refuses everything else with
a located error rather than compiling something it cannot represent. `conformance/` holds a
matrix that runs the same programs on every backend and compares the output, the exit code and
the trap position, so the differences are written down instead of discovered.

## 12. What is not there yet

async beyond the int64 gate (CONCURRENCY.md), `seal`, `rule`, generic traits, associated types, where-clauses, const
generics and a language server. Each of them is a compile error with a code, never a silent
wrong answer. String interpolation is not on that list because it works (section 1), and neither
is the package manager: `ruu add`, `ruu.json`, `ruu.lock` and `deps/` are described in
`docs/PACKAGES.md`.

