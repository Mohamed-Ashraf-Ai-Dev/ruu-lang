# Build a program in Ruu: a spending report

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

One program, built one step at a time. It starts as a program that prints a line and ends as a
command-line tool that reads a file of purchases, adds them up exactly, and prints a report by
category.

Every program on this page was run to produce the output printed under it, and
`tests/tutorial.test.js` runs each one again on every push: the output under a block is what that
program prints, byte for byte, on the interpreter and through the js backend. The last program,
which reads a file and takes its path from the command line, is compiled here and run by
`tests/tutorial_llvm.test.js` with the flags it needs, on both the interpreter and the llvm
backend.

What you need: Node.js 20 or newer for the interpreter, and a zig distribution for the native half
(`docs/INSTALL.md` has both, and `ruu backends` says which backends your machine can run).

## Step 1: a program that prints

```ruu
fn main() {
  print("spend: a report from a file of purchases");
}
```

```text
spend: a report from a file of purchases
```

`fn main()` is the entry point. `print` takes exactly one string, which is why a number later has to
go through `to_string`. There is no `return` at the end: a function that falls off its end returns
unit, and `main` is allowed to.

## Step 2: give the data a shape

The input is one purchase per line: an amount, a comma, a category. Hold it in a `const` first, so
the program can be run without a file, and print it back a line at a time:

```ruu
const SAMPLE: string = "12.50, food\n3.20,coffee\nnonsense\n40.00, books\n7.30,coffee";

fn main() {
  for line in string::lines(SAMPLE) {
    print(line);
  }
}
```

```text
12.50, food
3.20,coffee
nonsense
40.00, books
7.30,coffee
```

`string::lines` splits on `\n` and `\r\n` and gives the lines without their endings. A trailing
newline does not produce an empty last line.

A line becomes two fields with `string::split`, and `string::trim` takes the spaces off the ends:

```ruu
fn main() {
  let parts = string::split("  12.50 , food ", ",");
  print(to_string(parts.len()));
  print("[" + string::trim(parts[0]) + "]");
  print("[" + string::trim(parts[1]) + "]");
}
```

```text
2
[12.50]
[food]
```

## Step 3: give a line a type

A line is either a purchase or it is not. That is an optional, `?Expense`, and the parse returns
`none` for a line that does not fit instead of trapping.

```ruu
const SAMPLE: string = "12.50, food\n3.20,coffee\nnonsense\n40.00, books\n7.30,coffee";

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
  for line in string::lines(SAMPLE) {
    match parse_line(line) {
      some(e) => { print(e.category + " " + to_string(e.amount)); }
      none => { print("skipped: " + line); }
    }
  }
}
```

```text
food 12.50
coffee 3.20
skipped: nonsense
books 40.00
coffee 7.30
```

Four rules are doing the work here:

- **A plain value is allowed where an optional is expected.** `return Expense { ... }` needs no
  wrapper; `?Expense` accepts it. `none` is the other value of the type.
- **`match` on an optional has arms `some(x)` and `none`.** It has to cover both; the checker
  refuses a `match` that leaves one out (`E0213`).
- **`math::decimal_parse` returns a `Result`, not an optional,** because it has a reason to report.
  `Err(_)` throws the reason away; `Err(e)` would give you `e.code` and `e.message`. What that looks
  like is step 5.
- **`money` is exact.** It is stored as digits and a scale, never as a binary float:

```ruu
fn main() {
  print(to_string(0.10d + 0.20d));
  print(to_string(0.1 + 0.2));
}
```

```text
0.30
0.30000000000000004
```

The `d` suffix is a decimal literal, and `d as money` is the one conversion from one to an amount.
A `money` keeps its scale, so a total of seventy-three and a half prints as `73.50`:

```ruu
fn main() {
  var grand: money = 0.00d;
  let a: money = 10.50d;
  let b: money = 63.00d;
  grand = a + b;
  print(to_string(grand));
}
```

```text
73.50
```

## Step 4: add up by category

One more struct holds a category and its running total, and one function adds an expense to the
group it belongs to, creating the group the first time it sees it. `report` takes the text, so the
same function can be handed a file later.

```ruu
const SAMPLE: string = "12.50, food\n3.20,coffee\nnonsense\n40.00, books\n7.30,coffee";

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

fn report(text: string) {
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

fn main() {
  report(SAMPLE);
}
```

```text
food         12.50
coffee       10.50
books        40.00
total        63.00
1 line(s) skipped
```

The rules worth stopping on:

- **`&mut Vec<Bucket>` is a borrow.** The function writes into the caller's vector and returns
  nothing; without the `&mut` it would move the vector in and leave the caller without it.
- **The index is `uint64`.** `buckets.len()` is `uint64` and indexing takes an unsigned integer, so
  `var i = 0` (an `int32`) is refused on both `i < buckets.len()` (`E0201`) and `buckets[i]`
  (`E0209`) rather than converted for you.
- **`pad_left` and `pad_right` take a fill of exactly one code point,** which is why the space is
  written out.
- **Money adds exactly.** The total is `63.00`, not a float's `62.99999999999999`.

The same function on a second, smaller report, where nothing is skipped:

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

fn report(text: string) {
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

fn main() {
  report("3.00, tea");
}
```

```text
tea           3.00
total         3.00
```

## Step 5: the two ways a value can be absent

An optional says "there may be nothing here"; a `Result` says "either a value or a reason". They are
different types because they answer different questions, and a function that has a reason to report
returns a `Result`.

```ruu
struct Expense { amount: money, category: string }

fn describe(e: ?Expense) -> string {
  match e {
    some(x) => { return x.category + " " + to_string(x.amount); }
    none => { return "no expense"; }
  }
}

fn main() {
  print(describe(Expense { amount: 1.25d, category: "tea" }));
  print(describe(none));
}
```

```text
tea 1.25
no expense
```

`??` is the short form: the value if there is one, the right-hand side if there is not.

```ruu
fn pick(args: Vec<string>) -> string {
  return args.get(0) ?? "spending.txt";
}

fn main() {
  print(pick(Vec::new()));
  print(pick(Vec::from(["report.txt"])));
}
```

```text
spending.txt
report.txt
```

And a `Result` carries its reason, which is the difference that makes it worth a separate type:

```ruu
fn main() {
  match math::decimal_parse("nonsense") {
    Ok(d) => { print(to_string(d)); }
    Err(e) => { print(e.code); print(e.message); }
  }
}
```

```text
std::bad_decimal
"nonsense" is not a decimal number
```

## Step 6: read the file and take the path

Now the same program with its input where it belongs. `fs::read_text` returns a `Result`: the text,
or an error that carries a stable code such as `fs::not_found`. `os::args()` is the arguments after
a bare `--`, and the first of them is index 0.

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

fn report(text: string) {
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

fn main() {
  let path = os::args().get(0) ?? "spending.txt";
  let text = match fs::read_text(path) {
    Ok(t) => t,
    Err(e) => { print("cannot read " + path + ": " + e.code); os::exit(1); return; }
  };
  report(text);
}
```

```text
food         12.50
coffee       10.50
books        40.00
total        63.00
1 line(s) skipped
```

```sh
$ ruu run spend.ruu --cap=args --fs-open -- spending.txt
$ ruu build spend.ruu --backend=llvm --cap=args --fs-open --out=build && ./build/program spending.txt
```

Two things to notice, because both are decisions the language makes for you rather than things you
configure:

- **`fs::` and `os::args` are capabilities.** Without `--fs-open` (or `--fs-root=<dir>`) and
  `--cap=args` the calls are refused before they run, with a message naming the grant each needs.
  The interpreter and the compiled binary take the same flags, because a built artifact carries the
  policy it was built with.
- **A relative path is resolved against the directory you run the command from,** not the directory
  the source file is in. That is what a shipped binary does, so a program behaves the same from
  source and from a build.

**A failure you handle is an exit status you choose.** The `Err` arm prints one line and exits 1:

```sh
$ ruu run spend.ruu --cap=args --fs-open -- nope.txt
```

```text
cannot read nope.txt: fs::not_found
```

## Step 7: ship it

The same source builds to a native binary, to a JavaScript program, and to a wasm module:

```sh
$ ruu build spend.ruu --backend=llvm --cap=args --fs-open --out=build
$ ./build/program spending.txt
$ ruu build spend.ruu --backend=js --cap=args --fs-open --out=jsbuild
$ node jsbuild/program.mjs spending.txt
```

All three print the same five lines; the native build is the one `tests/tutorial_llvm.test.js`
compares against the interpreter.

The capability flags are build flags as well as run flags, because a built artifact carries its
policy: a binary built without `--cap=args` traps at the call with "this binary was built without
the capability: rebuild with --cap=args".

## Where to go next

- `docs/SPEC.md` is the normative language: every clause here has a numbered rule there.
- `docs/SYNTAX.md` is the one-table-per-category lookup for the surface syntax.
- `docs/ERRORS.md` has every diagnostic with the message it prints and what to do about it.
- `docs/FFI.md` is the next step if the program has to call a C library.
- `docs/STABILITY.md` says which of the language is stable and which parts are newer and narrower.

What this tutorial deliberately does not cover: concurrency (threads, channels, atomics), the FFI
boundary, and the graphics and UI kits. Each of those has its own page, and each has limits worth
reading before you depend on it. If you want to check your own understanding, `ruu test` runs every
`fn test_*()` in a file, and `docs/REFERENCE.md` has a runnable snippet under every rule.
