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

## 12. Build something real, step 1: the data

The rest of this page builds one program instead of showing one feature at a time. `spend` reads a
log of purchases and prints a per-category report, which needs money, a struct, an optional, a
`Result`, a `Vec` and a capability gate. Each step runs before the next one starts.

The log is one purchase per line, `amount, category`. The first job is a function that turns one
line into an `Expense`, or into `none` when the line is not one:

```ruu
struct Expense { amount: money, category: string }

fn parse_line(line: string) -> ?Expense {
  let parts = string::split(line, ",");
  if parts.len() != 2 { return none; }
  match math::decimal_parse(string::trim(parts[0])) {
    Ok(d) => { return Expense { amount: d as money, category: string::trim(parts[1]) }; }
    Err(_) => { return none; }
  }
}

fn main() {
  let lines = ["12.50, food", "3.20,coffee", "nonsense", "40.00, books"];
  var total: money = 0.00d;
  for line in lines {
    match parse_line(line) {
      some(e) => { total = total + e.amount; print(e.category + " " + to_string(e.amount)); }
      none => { print("skipped: " + line); }
    }
  }
  print("total " + to_string(total));
}
```

```text
food 12.50
coffee 3.20
skipped: nonsense
books 40.00
total 55.70
```

Four things in that program are worth stopping on. `?Expense` is a value or `none`, and a plain
`Expense` is allowed where `?Expense` is expected, so `return Expense { ... }` needs no wrapper.
`math::decimal_parse` returns a `Result` rather than an optional because it carries the reason it
failed; `Err(_)` throws the reason away, `Err(e)` would give you `e.code` and `e.message`. `d as
money` is the exact conversion from a decimal to an amount, with no float in between. And the total
is `money` all the way through, so `55.70` is exact rather than the `55.699999999999996` a binary
float would leave.

## 13. Step 2: a report instead of a list

A report groups by category. One struct holds a category and its running total, and one function
adds an expense to the group it belongs to, creating it the first time:

```ruu
struct Expense { amount: money, category: string }
struct Bucket { name: string, total: money }

fn parse_line(line: string) -> ?Expense {
  let parts = string::split(line, ",");
  if parts.len() != 2 { return none; }
  match math::decimal_parse(string::trim(parts[0])) {
    Ok(d) => { return Expense { amount: d as money, category: string::trim(parts[1]) }; }
    Err(_) => { return none; }
  }
}

fn add_to(buckets: &mut Vec<Bucket>, e: Expense) {
  var i: uint64 = 0;
  while i < buckets.len() {
    if buckets[i].name == e.category {
      buckets[i].total = buckets[i].total + e.amount;
      return;
    }
    i = i + 1;
  }
  buckets.push(Bucket { name: e.category, total: e.amount });
}

fn main() {
  let lines = ["12.50, food", "3.20,coffee", "nonsense", "40.00, books", "7.30,coffee"];
  var buckets: Vec<Bucket> = Vec::new();
  var skipped = 0;
  for line in lines {
    match parse_line(line) {
      some(e) => { add_to(&mut buckets, e); }
      none => { skipped = skipped + 1; }
    }
  }
  var grand: money = 0.00d;
  for b in buckets {
    print(string::pad_right(b.name, 10, " ") + string::pad_left(to_string(b.total), 8, " "));
    grand = grand + b.total;
  }
  print(string::pad_right("total", 10, " ") + string::pad_left(to_string(grand), 8, " "));
  print(to_string(skipped) + " line(s) skipped");
}
```

```text
food         12.50
coffee       10.50
books        40.00
total        63.00
1 line(s) skipped
```

`&mut Vec<Bucket>` is a borrow: the function writes into the caller's vector and returns nothing.
The index is `uint64` because `buckets.len()` is `uint64` and indexing takes an unsigned integer; a
`var i = 0` is `int32`, and the checker refuses both `i < buckets.len()` and `buckets[i]` rather
than converting for you (`E0201`, `E0209`). `pad_left` and `pad_right` take a fill of exactly one
code point, so the space is passed explicitly.

## 14. Step 3: read the log, and run it

The program now needs a file and a path from the command line. `fs::read_text` returns a `Result`
whose `Err` carries a stable code, and `string::lines` splits text into lines without their
endings:

```ruu check
struct Expense { amount: money, category: string }
struct Bucket { name: string, total: money }

fn parse_line(line: string) -> ?Expense {
  let parts = string::split(line, ",");
  if parts.len() != 2 { return none; }
  match math::decimal_parse(string::trim(parts[0])) {
    Ok(d) => { return Expense { amount: d as money, category: string::trim(parts[1]) }; }
    Err(_) => { return none; }
  }
}

fn add_to(buckets: &mut Vec<Bucket>, e: Expense) {
  var i: uint64 = 0;
  while i < buckets.len() {
    if buckets[i].name == e.category {
      buckets[i].total = buckets[i].total + e.amount;
      return;
    }
    i = i + 1;
  }
  buckets.push(Bucket { name: e.category, total: e.amount });
}

fn main() {
  let path = os::args().get(0) ?? "spending.txt";
  let text = match fs::read_text(path) {
    Ok(t) => t,
    Err(e) => { print("cannot read " + path + ": " + e.code); os::exit(1); return; }
  };
  var buckets: Vec<Bucket> = Vec::new();
  var skipped = 0;
  for line in string::lines(text) {
    match parse_line(line) {
      some(e) => { add_to(&mut buckets, e); }
      none => { skipped = skipped + 1; }
    }
  }
  var grand: money = 0.00d;
  for b in buckets {
    print(string::pad_right(b.name, 10, " ") + string::pad_left(to_string(b.total), 8, " "));
    grand = grand + b.total;
  }
  print(string::pad_right("total", 10, " ") + string::pad_left(to_string(grand), 8, " "));
  if skipped > 0 { print(to_string(skipped) + " line(s) skipped"); }
}
```

`os::args()` is the arguments after a bare `--` on the command line, and the first of them is
index 0. `os::args` and `fs::` are both default-deny, so the run has to grant them:

```sh
$ printf '12.50, food\n3.20,coffee\nnonsense\n40.00, books\n7.30,coffee\n' > spending.txt
$ ruu run spend.ruu --cap=args --fs-open -- spending.txt
```

```text
food         12.50
coffee       10.50
books        40.00
total        63.00
1 line(s) skipped
```

Without the grant the program stops before it reads anything, and says which capability is
missing: `runtime error [std] os::args: os::args needs the capability: run with --cap=args
(os::denied)`. A path that is not there is an `Err` you handle, and the program exits 1 with the
code in the message:

```sh
$ ruu run spend.ruu --cap=args --fs-open -- nope.txt
```

```text
cannot read nope.txt: fs::not_found
```

One thing to know before you move the program: `fs::` resolves relative paths against the
directory you run the command from, not the directory the program lives in. `ruu run
~/tools/spend.ruu -- spending.txt` reads `./spending.txt` where you are standing. That is
what a built binary does too, so a program behaves the same from source and from a shipped
artifact; `--fs-root=<dir>` bounds it when you want the other behaviour, and `docs/STDLIB.md` has
the details.

The same file compiles to a native binary or a JavaScript program when you want to hand it to
someone, and `--cap=` and `--fs-open` are build flags there too:

```sh
$ ruu build spend.ruu --backend=llvm --out=build --cap=args --fs-open
$ ./build/program spending.txt
```

## 15. What is not there yet

async beyond the int64 gate (CONCURRENCY.md), `seal`, `rule`, generic traits, associated types, where-clauses, const
generics and a language server. Each of them is a compile error with a code, never a silent
wrong answer. String interpolation is not on that list because it works (section 1), and neither
is the package manager: `ruu add`, `ruu.json`, `ruu.lock` and `deps/` are described in
`docs/PACKAGES.md`.

