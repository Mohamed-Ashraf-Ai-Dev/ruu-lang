# Build a program in Ruu: a spending report

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

One program, built one step at a time. It starts as a program that prints a line and ends as a
command-line tool that reads a file of purchases, adds them up exactly, and prints a report by
category.

Every program on this page was run twice: on the interpreter (`ruu run`) and compiled to a native
binary (`ruu build --backend=llvm`), and both print the same bytes and exit with the same status.
That is not a claim you have to take on trust: `tests/tutorial_llvm.test.js` compiles every program
printed here with the llvm backend, runs it next to the interpreter, and fails if the two disagree
or if a step stops compiling. `tests/docs_examples.test.js` runs the interpreter half.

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

```sh
$ ruu run spend.ruu
$ ruu build spend.ruu --backend=llvm --out=build && ./build/program
```

`fn main()` is the entry point. `print` takes exactly one string, which is why a number later has to
go through `to_string`. There is no `return` at the end: a function that falls off its end returns
unit, and `main` is allowed to.

## Step 2: read a file

The input is one purchase per line: an amount, a comma, a category. Write this `spending.txt` next
to the program:

```text
12.50, food
3.20,coffee
nonsense
40.00, books
7.30,coffee
```

Reading it is `fs::read_text`, which returns a `Result`: the text, or an error that carries a stable
code such as `fs::not_found`.

```ruu check
fn main() {
  let text = match fs::read_text("spending.txt") {
    Ok(t) => t,
    Err(e) => { print("cannot read spending.txt: " + e.code); os::exit(1); return; }
  };
  for line in string::lines(text) {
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

```sh
$ ruu run spend.ruu --fs-open
$ ruu build spend.ruu --backend=llvm --fs-open --out=build && ./build/program
```

Two things to notice, because both are decisions the language makes for you rather than things you
configure:

- `fs::` is a capability. Without `--fs-open` (or `--fs-root=<dir>`) the call is refused before it
  runs, with a message naming the grant it needs. The interpreter and the compiled binary take the
  same flag.
- A relative path is resolved against the directory you run the command from, not the directory the
  source file is in. That is what a shipped binary does, so a program behaves the same from source
  and from a build.

`string::lines` splits on `\n` and `\r\n` and gives the lines without their endings. A trailing
newline does not produce an empty last line.

## Step 3: give a line a type

A line is either a purchase or it is not. That is an optional, `?Expense`, and the parse returns
`none` for a line that does not fit instead of trapping.

```ruu check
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
  let text = match fs::read_text("spending.txt") {
    Ok(t) => t,
    Err(e) => { print("cannot read spending.txt: " + e.code); os::exit(1); return; }
  };
  for line in string::lines(text) {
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

```sh
$ ruu run spend.ruu --fs-open
$ ruu build spend.ruu --backend=llvm --fs-open --out=build && ./build/program
```

Four rules are doing the work here:

- **A plain value is allowed where an optional is expected.** `return Expense { ... }` needs no
  wrapper; `?Expense` accepts it. `none` is the other value of the type.
- **`match` on an optional has arms `some(x)` and `none`.** It has to cover both; the checker
  refuses a `match` that leaves one out (`E0213`).
- **`math::decimal_parse` returns a `Result`, not an optional,** because it has a reason to report.
  `Err(_)` throws the reason away; `Err(e)` would give you `e.code` and `e.message`.
- **`money` is exact.** `12.50` is stored as digits and a scale, never as a binary float, so
  `0.10 + 0.20` is `0.30` and not `0.30000000000000004`. `d as money` is the one conversion from a
  decimal literal to an amount, and it is exact.

## Step 4: add up by category

One more struct holds a category and its running total, and one function adds an expense to the
group it belongs to, creating the group the first time it sees it.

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
  let text = match fs::read_text("spending.txt") {
    Ok(t) => t,
    Err(e) => { print("cannot read spending.txt: " + e.code); os::exit(1); return; }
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

```text
food         12.50
coffee       10.50
books        40.00
total        63.00
1 line(s) skipped
```

```sh
$ ruu run spend.ruu --fs-open
$ ruu build spend.ruu --backend=llvm --fs-open --out=build && ./build/program
```

The rules worth stopping on:

- **`&mut Vec<Bucket>` is a borrow.** The function writes into the caller's vector and returns
  nothing; without the `&mut` it would move the vector in and leave the caller without it.
- **The index is `uint64`.** `buckets.len()` is `uint64` and indexing takes an unsigned integer, so
  `var i = 0` (an `int32`) is refused on both `i < buckets.len()` (`E0201`) and `buckets[i]`
  (`E0209`) rather than converted for you.
- **`pad_left` and `pad_right` take a fill of exactly one code point,** which is why the space is
  written out. `to_string` on a `money` keeps its scale: `10.50` prints as `10.50`.
- **Money adds exactly.** The total is `63.00`, not a float's `62.99999999999999`.

## Step 5: take the path from the command line

The last step turns the fixed name into an argument and makes the failure path a real exit status.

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

- **`os::args()` is the arguments after a bare `--`,** and the first of them is index 0. `?? ` gives
  a fallback when there is no argument, so `spend.ruu` with no argument reads `spending.txt`.
- **`os::args` is default-deny,** like `fs::`. Without `--cap=args` the program stops before it
  reads anything and says which capability is missing.
- **A failure you handle is an exit status you choose.** The `Err` arm prints one line and exits 1:

```sh
$ ruu run spend.ruu --cap=args --fs-open -- nope.txt
```

```text
cannot read nope.txt: fs::not_found
```

## Step 6: ship it

The same source builds to a native binary, to a JavaScript program, and to a wasm module:

```sh
$ ruu build spend.ruu --backend=llvm --cap=args --fs-open --out=build
$ ./build/program spending.txt
$ ruu build spend.ruu --backend=js --cap=args --fs-open --out=jsbuild
$ node jsbuild/program.mjs spending.txt
```

All three print the same five lines; the native build was the one the test above compares against
the interpreter, and the js and wasm builds were run by hand on this tree and agree.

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
