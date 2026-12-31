# Ruu for an AI agent

This guide is written for a model that has never seen Ruu and has to build a real app in it. Read
it top to bottom once (about fifteen minutes), then keep it open while you write. Every command in
here is run by `tests/ai_guide.test.js`, so the guide cannot drift away from the tree.

Nothing here is aspirational: where something is not verified, it says so.

## 1. What Ruu is

A small statically typed language: ownership and borrow checking at compile time, no garbage
collector, no null, `?T` and `Result<T>` for absence and failure. The compiler is JavaScript and
runs on Node 20+ with no install step and no network. It has its own IR and optimizer and four
backends:

| backend | produces | needs |
|---|---|---|
| `js` (default) | `program.mjs` + `ruu-runtime.mjs`, runs on Node 20+ | nothing |
| `llvm` | a native binary through zig | a zig toolchain |
| `wasm` | a `.wasm` module + a Node harness | a zig toolchain |
| `android` | a signed debug APK or a release AAB, assembled in the tree | node and zig |

`node bin/ruu.js backends` prints what this machine can do.

## 2. Learn it fast: read these ten, in this order

1. `docs/QUICKSTART.md` - install, `check`, `run`, `test`, `build`, flags.
2. `examples/fib.ruu` - functions, `if`, `for i in 1..n`, checked arithmetic, `as` casts.
3. `examples/structures.ruu` - `struct`, `impl`, `&mut self`, `Vec<T>`, `?int64`, `??`, `while`.
4. `docs/TYPES.md` - the type system, integers, decimals and money, floats, ownership rules.
5. `docs/REFERENCE.md` - the language reference: every construct with a runnable snippet. Keep it
   open; it is the answer to "how do I write X".
6. `docs/STDLIB.md` - every standard function by module (`io`, `fs`, `string`, `colls`, `math`,
   `time`, `json`, `crypto`, `net`, `process`, `os`, `sqlite`, `image`, ...).
7. `docs/KIT.md` - the widget set: themes, tokens, buttons, lists, inputs, chips, scrolling.
8. `examples/kit-demo/kitdemo.ruu` - a complete kit app: layout, touch events, scrolling, buttons.
9. `docs/GFX.md` and `examples/android-project/main.ruu` - a canvas, drawing, and presenting it.
10. `docs/ANDROID.md` - Android from a clean machine to an APK: the project, the build, signing,
    permissions, and the evidence level behind each claim. `docs/ANDROID_PLATFORM.md` beside it is
    the services reference: the `android` module, the wrapper, the manifest decisions, verification.

Then `docs/SYNTAX.md` as the one-table-per-category lookup, `docs/ERRORS.md` when a diagnostic needs
the whole story, `docs/GRAMMAR.md` if you want the grammar itself, and `docs/CAPABILITIES.md` for
what the compiler refuses and why.

## 3. One-page syntax cheat sheet

Every `ruu` block on this page is a complete program, not a fragment: `tests/docs_examples.test.js`
compiles each one and, where the block prints something, checks the output against what the page
says. Copy any block into a file and it builds as it stands.

### Functions and bindings

```ruu
fn add(a: int64, b: int64) -> int64 { return a + b; }

fn main() {
  let x = 41;                      // immutable binding; the type is inferred
  var y: int64 = 0;                // mutable
  y += 1;                          // compound assignment
  let cast: int64 = x as int64;    // explicit cast; there are no implicit narrowing casts
  print(to_string(add(cast, y)));  // 42
}
```

```text
42
```

### Control flow

```ruu
fn main() {
  let x = 41;
  var y: int64 = 0;
  if x > 0 { print("positive"); } else if x == 0 { print("zero"); } else { print("negative"); }
  while y < 3 { y += 1; }
  for i in 1..4 { print(to_string(i)); }          // 1, 2, 3: the end is exclusive
  let items: Vec<int64> = Vec::from([7, 8]);
  for v in items { print(to_string(v)); }         // iterate a collection
  loop { break; }                                 // unconditional loop
}
```

```text
positive
1
2
3
7
8
```

### `match`

A `match` arm is an expression, so a `return` inside one needs a block.

```ruu
fn classify(n: int64) -> string {
  match n {
    0 => { return "zero"; }
    1 | 2 => { return "small"; }
    k if k < 0 => { return "negative " + to_string(k); }
    _ => { return "other"; }
  }
}

fn main() {
  print(classify(2));
  print(classify(-5));
}
```

```text
small
negative -5
```

### Structs and `impl`

```ruu
struct Point { x: int64, y: int64 }

impl Point {
  fn new(x: int64, y: int64) -> Self { return Self { x: x, y: y }; }
  fn len2(&self) -> int64 { return self.x * self.x + self.y * self.y; }
  fn move_by(&mut self, d: int64) { self.x += d; }
}

fn main() {
  var p = Point::new(3, 4);
  p.move_by(1);
  print(to_string(p.len2()));   // 32
}
```

```text
32
```

### Enums, and `match` as an expression

```ruu
enum Shape { Circle(int64), Rect(int64, int64), Empty }

fn area(s: Shape) -> int64 {
  return match s {
    Shape::Circle(r) => r * r * 3,
    Shape::Rect(w, h) => w * h,
    Shape::Empty => 0,
  };
}

fn main() {
  print(to_string(area(Shape::Rect(2, 3))));   // 6
}
```

```text
6
```

### Optionals and `Result`

A plain value is allowed where `?T` is expected. `core::ok(v)` and `core::err(code, message)`
build a `Result`; `?` returns the `Err` unchanged.

```ruu
fn parse(s: string) -> Result<int64> {
  if s == "" { return core::err("empty", "parse: the text is empty"); }
  return core::ok(1);
}

fn twice(s: string) -> Result<int64> {
  let n = parse(s)?;              // ? returns the Err unchanged
  return core::ok(n * 2);
}

fn main() {
  let maybe: ?int64 = 5;
  if maybe != none { print(to_string(maybe ?? 0)); }   // ?? is "or this default"
  let name: ?string = none;
  print(to_string(name == none));
  match parse("x") { Ok(n) => print(to_string(n)), Err(e) => print(e.code) }
  match twice("") { Ok(n) => print(to_string(n)), Err(e) => print(e.code) }
}
```

```text
5
true
1
empty
```

### Collections, strings, secrets

`push` mutates, so the `Vec` has to be `var`. A `secret` is opaque: it cannot be printed,
compared or converted, only measured, compared in constant time with `secret_eq`, or revealed
inside `unsafe`.

```ruu
fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(1);
  print(to_string(v.len()) + " " + to_string(v.get(0) ?? 0));
  let s = "text";
  let joined = s + "!";                    // + on strings copies
  print(to_string(string::byte_len(joined)) + " " + string::to_upper(joined));
  shield let key = crypto::random_secret(32);   // wiped when the scope exits
  print(to_string(crypto::secret_len(key)));
}
```

```text
1 1
5 TEXT!
32
```

### Native symbols, `unsafe`, and imports

`extern "C" fn` declares a symbol the host provides, and calling one needs `unsafe`. `import gfx;`
pulls in a module; a program built straight from a file resolves it through `--module-root`, and a
project through `"modules"` in `ruu.json`. Both are shown together in the canvas program below.
The device canvas modules (`gfx`, `gl`, `gl2d`, `gl3d`, `touch`, `scene`, `tween`, `particles`,
`physics`, `collide`, `sound`) live in the source checkout's `engine/gpu` and `compiler/stdruu`,
and `engine/gpu` is not part of the npm package, so point `--module-root` or `"modules"` at your
checkout; the CPU canvas in `examples/gfx` does ship with the package.

Conventions that surprise people:

- `print(x)` prints a line and takes a string; convert with `to_string(...)`.
- There is no implicit truthiness: write `if n != 0`, not `if n`.
- `&T` borrows, `&mut T` borrows mutably, and the borrow checker rejects aliasing at compile time.
- A method that mutates its receiver (`Vec::push`) needs the receiver bound with `var`.
- Integer arithmetic is checked: overflow traps (`[std]` runtime error), it does not wrap.
- Struct fields are private outside the module unless the struct is `pub`.

## 4. Standard modules

`docs/STDLIB.md` has the full list with signatures. The ones you will reach for first:

| module | what it is for |
|---|---|
| `io` | `print`, `print_line`, `eprint`, `read_line`, `read_all` |
| `fs` | `read_text`, `write_text`, `append_text`, `exists`, `list_dir`, `size`, `create_dir_all` (needs `--fs-root=<dir>`) |
| `string` | `byte_len`, `to_upper`, `to_lower`, `trim`, `split`, `join`, `pad_left`, `replace`, `find` (returns `?uint64`), `slice` (returns `Result<string>`), `starts_with`, `contains` |
| `colls` / `Vec<T>` | `push`, `pop`, `get`, `set`, `len`, `sort`, maps and sets |
| `math` / `float` / `fmath` | `math`: exact integer and decimal maths, `pow`, rounding, `min`/`max`; `float`: the exact side of IEEE-754 (`floor`, `round_half_even`, `sqrt`, `clamp`, the constants, the classification predicates), total, NaN in and NaN out; `fmath`: the transcendentals as plain Ruu source (`sin`, `exp`, `log`, `pow`, `hypot`, `atan2`, ...), bit-identical on every backend, which is why they are not in `float` |
| `path` | lexical paths: `normalize`, `file_name`, `extension`, `stem`, `parent`, `with_extension`, `components` |
| `rand` | a seedable generator: `seed`, `int_in`, `pick`, `float01`, `bool`, `shuffle_int` (not for secrets; use `crypto`) |
| `time` | `now_ms`, sleep, formatting |
| `json` | parse and build JSON values |
| `crypto` | sha256/512, sha3, blake2b, hmac, aead, argon2id, `random_secret`, hex |
| `net` | HTTP client, http only, and only hosts you allow with `--net-allow=host` |
| `process` / `os` | child processes (`--cap=spawn`), environment and args (`--cap=env,args`) |
| `sqlite` | an embedded database (`docs/STDLIB.md` for the handle API) |

And the higher-level modules in `compiler/stdruu/`, which a project imports through `ruu.json`'s
`"modules"`:

`kit`, `kitbutton`, `kitdraw`, `kitfont`, `kittext`, `kitscroll`, `ui` (layout and widgets),
`gfx` (CPU canvas: shapes, text, blit, swap), `gl`, `gl2d`, `gl3d`, `touch` (event polling),
`scene`, `tween`, `particles`, `physics`, `collide`, `sound`, `channel` (Android services:
`gps`, `notify`, `share`, `clipboard_get/set`, `perm_request`, `pick`), `androidapi` (the dynamic
bridge: any public Android class, method or field by name, batched), `web`, `reactive`.

### Minimal canvas app (the smallest thing that draws)

This one is compile-checked rather than run: it needs a device surface, and it never returns.
Put it in a project with your checkout's `engine/gpu` in `"modules"` and build the APK with
`--backend=llvm`: `gfx` has only the llvm implementation, and `ruu check` prints a line saying
that is the one it read.

```ruu check
import gfx;
import font;
extern "C" fn ruu_gfx_blit(x: int64, y: int64) -> int64;
extern "C" fn ruu_gfx_swap() -> int64;
extern "C" fn ruu_gfx_sleep(ms: int64);

fn main() {
  var c = gfx::new_canvas(1080, 2400);
  gfx::clear(c, gfx::rgb(24, 28, 40));
  // TEXT A PERSON READS IS A REAL FACE. Load one once - from the APK's assets (font::from_asset),
  // a file (font::load) or bytes carried in the program (font::from_bytes) - and draw through
  // font::. This is the line that decides whether the screen looks like an app or a terminal:
  // gfx::draw_text_bitmap is the 5x7 bitmap fallback, for the bitmap on purpose, never for body
  // text, buttons or labels.
  let face = match font::from_asset("fonts/face.ttf") {
    Ok(f) => { f }
    Err(e) => { return; }
  };
  font::draw(&mut c, &face, "hello", 40, 100, 32, font::REGULAR, gfx::rgb(235, 240, 250));
  unsafe {
    ruu_gfx_blit(0, 0);
    ruu_gfx_swap();
    while true { ruu_gfx_sleep(500); }   // keep the frame on screen
  }
}
```

### Minimal kit app (a screen with a title, a list and a button)

```ruu
import kit; import kitbutton; import kitdraw; import touch;

fn main() {
  let t = kit::dark();
  let tk = kit::tokens();
  var content = kit::box_col(12, kit::pad(24));
  kit::add(&mut content, kit::tapp_bar(&t, &tk, "Tasks"));
  kit::add(&mut content, kit::tlist_row(&t, &tk, "Buy milk", "", 1));
  kit::add(&mut content, kitbutton::button("Add", 2, kit::fixed(56), kit::fill(1), &kitbutton::default_style()));
  var st = kitbutton::new_state(24);
  kitbutton::register(&mut st, 2, kitbutton::default_style());
  // Draw the tree every frame and feed touch::poll() events into the widgets; see
  // examples/kit-demo/kitdemo.ruu for the full loop (layout, scroll, hit testing, redraw).
}
```

The two sizes on a child are read **along the parent first, across it second**. This tree is a
column, so the first size is the button's height and the second is its width: `kit::fixed(56),
kit::fill(1)` is a 56 px tall button across the full width. Reversed - which is what an earlier
version of this example said - it lays out 56 px wide and the full height instead. Measured with
`kit::layout` on a 1080x2280 surface with the column's 24 px pad: the corrected order gives w=1032
h=56, the reversed one gives w=56 h=2232. In a row the first size is the width.

The full loop - layout the tree, draw it, poll `touch::poll()`, hand each event to
`kitscroll::on_event` and `kitbutton::on_event_in`, then `kitbutton::take_tapped` - is in
`examples/kit-demo/kitdemo.ruu`. Copy that shape; do not invent your own event plumbing.

**`kitdraw::draw` renders every box's text with the 5x7 bitmap font** - titles, list rows, button
labels, status lines - at scale 2 (compiler/stdruu/kitdraw.ruu:45). It is the one place in the kit
that has not moved to a real face, and a screen drawn with it looks like a terminal no matter what
the rest of the app does. `kittext` already MEASURES with a real face (`kittext::shaped_metrics`,
`font::measure`), so the kit currently measures for one font and draws in another. For text a person
reads, draw it through `font::`, or lay the runs out with `kittext` and draw them with
`kitfont::draw_runs`, which is what `examples/kit-demo-ar/kitdemo.ruu:337` and
`examples/apkraf/app.ruu:1236` do (`kitfont::draw_ltr_chain` and `draw_rtl_chain` draw one string).

### Coordinates: what you draw at is what you hit at

Draw and hit-test in one space. A widget laid out at `(x, y)` is hit at `(x, y)`: `kit::layout`
puts a rect on every box, `kitdraw::draw` paints at that rect, and `kit::hit(&root, x, y)` and the
touch events (`touch::Event.x`, `.y`) use the same numbers. Never add or subtract a margin, an
inset or a status-bar height to a touch point. The wrapper applies the system-bar insets itself, so
the surface is the content area; `screen::area()` gives its size to lay out in (`w`, `h`) and
`screen::insets()` is zero. Only a build made with `--full-bleed` puts the surface under the system
bars; then `screen::insets()` says how far to keep controls clear. If your taps only work above a
button, your own code is offsetting them. `tests/kit_hit_space.test.js` pins this.

**The surface changes size under a running program, so read its size on every pass.** The keyboard
coming up, a rotation and a split window all resize the surface while `main()` keeps running. A size
read once before the loop is a layout built in a guessed space: the surface shrinks, the program
keeps drawing at the old scale, and the bottom of the layout - usually the buttons - is off the
surface. `examples/msgapp/main.ruu` reads `ruu_gfx_width()`/`ruu_gfx_height()` at the top of every
pass and rebuilds what depends on them, and `examples/apkraf/main.ruu` does the same; the comment at
`examples/msgapp/main.ruu:50-57` says why. `screen::poll()` is the other correct way: it reports the
new size once per change, and `examples/android-lifecycle/main.ruu:86` calls it in its loop.

**If you draw into a fixed canvas and scale it to the surface, map the finger into that canvas
before hit-testing.** `touch::Event.x`/`.y` arrive in the surface's own pixels; the rects you laid
out are in your canvas. Those are the same space only when the scale is 1 and the origin is 0. At
the emulator's scale of 3, a tap on a button reports 540 against a rect that ends at 312 and hits
nothing, which reads as a broken hit test rather than as a coordinate-space mistake.
`examples/snake/snake.ruu:946` does it in one line, `tap(&mut g, (e.x - ox) / k, (e.y - oy) / k)`,
and `examples/physlab/main.ruu:62-63` does the same arithmetic.

**The census, so this is a rule rather than an opinion.** Twelve files under `examples/` read
`ruu_gfx_width` as of 2b194165, and this count moves as the files are fixed. Two re-read it every pass (`examples/msgapp/main.ruu`, `examples/apkraf/main.ruu`)
and one uses `screen::poll()` (`examples/android-lifecycle/main.ruu`); two map the finger correctly
(`examples/snake/snake.ruu`, `examples/physlab/main.ruu`). Four have both defects -
`examples/todo-app/main.ruu`, `examples/kit-demo-ar/masrofy.ruu`, `examples/kit-demo-ar/kitdemo.ruu`
and `examples/kit-demo/kitdemo.ruu` - and three have the cached size only, with the mapping right or
with no touch at all: `examples/snake/snake.ruu`, `examples/physlab/main.ruu`,
`examples/android-startup/main.ruu`. Two have no frame loop, where a stale size changes a reported
number rather than a target: `examples/android-perf/main.ruu`, `examples/kit-demo/filltest.ruu`.

`examples/todo-app/main.ruu` is the worked example this guide is built around, and it had both
defects: it read the size once before its loop and hit-tested canvas coordinates against surface
pixels, so with the keyboard up its buttons were drawn and dead to touch. Both halves are fixed in
one change on purpose: a size fix without the mapping produces a screen where the buttons are
visible with the keyboard up and every one of them does nothing, which is harder to notice than
either defect alone.

**One caveat for the kit demos.** They hit-test a kit tree through `kit::hit` rather than
hand-written rects, so the mapping edit is the same arithmetic but has to happen BEFORE `kit::hit`
is called, not inside it. Copying the todo-app edit verbatim into a kit app puts the conversion in
the wrong place.

## 5. Commands

```bash
node bin/ruu.js check  app.ruu                     # type + ownership check, fast
node bin/ruu.js run    app.ruu                     # run on the interpreter
node bin/ruu.js test   app.ruu                     # run every fn test_*() in the file
node bin/ruu.js build  app.ruu --backend=js --out=build
node bin/ruu.js build  app.ruu --backend=llvm --out=native      # needs zig; the only backend that
                                                  # can call extern "C" (gfx, kit, gl)
node bin/ruu.js backends                           # what can run here
node --test tests/                                 # the compiler's own suite
```

The `js` backend cannot compile a program that calls `extern "C"` (so any `gfx`, `kit` or `gl`
app): it refuses with a located `E-BACKEND` error. Logic programs build and run with `js`; a
drawing app is built for `llvm` or `android`.

Flags you will need: `--out=<dir>` (`-o`), `--backend=`, `--target=`, `--mode=debug|release`,
`--fs-root=<dir>` (let `fs::` reach a directory), `--cap=env,args|spawn`, `--net-allow=host`,
`--allow=<cap,...>` (the only capabilities any package may use), `-- <args>` (the program's args).

## 6. Build an APK

A project is a directory:

```text
my-app/
  ruu.json        name, package, version, versionCode, entry, icon, permissions, minSdk,
                  targetSdk, fullscreen, fullBleed, orientation, sign, modules, splash
  icon.png        512x512 or any square PNG
  main.ruu        the entry named by ruu.json "entry"
  ...             any other .ruu files it imports
```

`examples/android-project/ruu.json` is a complete example. One command builds a signed debug APK:

```bash
node bin/ruu.js build android my-app/main.ruu \
  --package=dev.ruu.myapp --name="My App" --version-code=1 --out=out
```

- The APK lands in `--out` (default `build/`), named after the package.
- `--package` sets the install identity, the label and the data directory; it must be a valid Java
  package name (lowercase segments, no spaces, no non-ASCII).
- The wrapper hosts the app: it creates the surface, loads `libprogram.so` and calls the program.
  A normal build opens straight into the app's own UI: no gate, no tap. The black "report gate"
  with the buttons "1. Load the library only / 2. Create the surface only / 3. Run the program" is
  the test harness and is not part of any app; it exists only in a build made with `--report-gate`
  (the emulator tests use that). It also appears, on purpose, when `libprogram.so` fails to load,
  because the report is then the only place the reason is shown. See `docs/ANDROID_PLATFORM.md`.
- CI builds the same two commands for the demo apps: see the workflow that runs
  `node bin/ruu.js build android examples/kit-demo/kitdemo.ruu --package=dev.ruu.kitdemo ...` and
  `node bin/ruu.js build android engine/gpu/android/gpu_main.ruu --package=dev.ruu.gpu2 ...`, then
  installs them in an emulator and screenshots each stage.

Verification levels, and say which one you did:

- **host-verified**: `check`, `run`, `test`, and the `js`/`llvm`/`wasm` builds ran on your machine.
- **emulator-verified**: the APK installed and ran in an Android emulator (screenshots, logcat).
- **device-verified**: the APK installed and ran on a real phone.

An APK that built is not an APK that runs. If you did not install it, say "built, not run".

## 7. Common mistakes and what the compiler tells you

| what you wrote | what it says | the fix |
|---|---|---|
| `print(x)` with `x: int64` | `expected string, found int64` | `print(to_string(x))` |
| `if n { }` with `n: int64` | `expected bool, found int64` | `if n != 0 { }` |
| `let a = 1; a = 2;` | `E0300: cannot assign: 'a' is not mutable` | `var a = 1;` |
| two live `&mut` to the same value | a borrow error naming both uses | end the first borrow, or use one at a time |
| using a value after moving it | `E0700: 'v' was moved and cannot be used here` | borrow (`&x`) or clone explicitly |
| `&G` where `G` is a module-level `var` | `E0703: a global borrow requires a non-escaping leaf function with no closures or indirect calls` | copy it into a local first: `let g = G;` then pass `&g`. The copy is the value's handle and offsets, not its contents, so this is cheap - it is the price of a global that a function has to hand to another function |
| `s + n` with `n: int64` | `operator '+' cannot be applied to string and int64` | `s + to_string(n)` |
| an import that is not in a module root | `E0401`/`E0402`: cannot read module file | add the directory to `ruu.json` `"modules"` or pass `--module-root=` |
| `fs::read_text` outside the root | `fs::outside_root` at run time | `--fs-root=<dir>` |
| `os::env` with no capability | `os::denied` at run time | `--cap=env` |
| `net::http_get` to an unlisted host | `net::denied` at run time | `--net-allow=host` |
| calling `extern` without `unsafe` | `E0310: 'abs' is a foreign C function and may only be used inside an 'unsafe' block` | wrap the call in `unsafe { }` |
| `secret` used as `bytes` | `E0200: expected secret, found bytes` | `crypto::secret_from_bytes(b)` |
| integer overflow | runtime trap `[overflow]` naming the value that does not fit | use a wider type or check first |

Runtime traps are errors, not silent wraps: the program exits nonzero and names the operation and
line. A trap is never "the program printed nothing".

## 8. Honest limits of an app today

What a Ruu app can do now, verified where it says so:

- **UI**: a CPU canvas (`gfx`) presented to the surface, or OpenGL (`gl`, `gl2d`, `gl3d`), with the
  `kit` widget set on top (themes, tokens, buttons, lists, inputs, chips, tabs, scrolling, text with
  real font metrics). Emulator-verified for the kit and GPU demos.
- **Input**: touch events (`touch::poll()`) with tap, drag, scroll and long-press handled by the kit
  widgets. Text entry on Android arrives through the wrapper's hidden `EditText`, which writes
  `files/kbd_text.txt` as `<seq> <done>\n<text>` on every keystroke; a program reads that file. There
  is **no cross-platform text-field widget** yet, so a form needs that file read on Android and
  something else on the desktop backends.
- **Storage**: `fs::` inside the allowed root; on Android that is the app's own files directory.
  `sqlite` is available as a module, and it is device-confirmed on a realme RMX5070, Android 16
  (API 36) - see `docs/ANDROID_PLATFORM.md`.
  The SQLite archive is not committed; build it with `compiler/backend/vendor/sqlite/build.sh`.
- **Network**: `net::` is HTTP only and only to hosts you allow at build time. There is no TLS
  client for arbitrary hosts in the `js` backend, and Android network use is device-confirmed on
  the same phone (http and https, `docs/ANDROID_PLATFORM.md`).
- **Android services**: `channel::` is the public functions declared in
  `compiler/stdruu/channel.ruu`, all over the wrapper's one `channel::call` path. That file is the
  list and it is the only count worth quoting, because it is the one that moves with the code; the
  per-call notes, including which calls answer on a device and which are host-verified only, are in
  `docs/ANDROID_PLATFORM.md`.
- **Concurrency**: real workers, not an inline queue. `concurrent::spawn_int64` and
  `join_int64` with move-only handles, bounded int64/string/bytes channels with blocking send and
  receive, `AtomicInt64` and `AtomicBool`, `MutexInt64`, lazy int64 futures and structured int64
  tasks. The interpreter and the Node JS backend run them on worker threads; native LLVM uses
  POSIX threads on Linux and macOS; the Android and Windows targets build them but have never been
  run here; WASM and browser JS refuse a concurrency call at build time. `docs/CONCURRENCY.md` is
  the contract, gate by gate, including what each one refuses and what `atomic { }` is not.
- **Any other Android API**: `androidapi` reaches a public Android class, method or field by name
  through the wrapper's reflection bridge, so an API with no typed module is not out of reach. Calls
  go in-process through JNI (`transport()` says `direct`), so a call is microseconds, not a round
  trip; the file channel is still there for UI-thread work (`run_ui`) and as the fallback. No
  listener ever re-enters Ruu: it writes into a ring buffer and Ruu reads it on its own loop, and a
  UI call is posted and answered the same way. Permissions go through `request_permissions()` and
  arrive as an event too. No hidden APIs. Host-verified only: it has not run on a device yet.
- **Sound**: `sound` and `webaudio` play files; the Android path goes through the wrapper's
  MediaPlayer.
- **Text you show a person**: `font` (`compiler/stdruu/font.ruu`) is the ordinary text call. Load a
  TrueType face once - `font::from_asset("fonts/face.ttf")` when it ships in the app's assets,
  `font::load(path)` when it is a file, `font::from_bytes(bytes)` when the program carries it; each
  has a `_pair` form for a regular and a bold face, and none of them guesses between the two - then
  `font::draw(&mut c, &face, s, x, y_baseline, px, font::REGULAR, color)`, `font::measure`,
  `font::wrap` and `font::line_h` - all in pixels, all shaped and antialiased. `gfx::draw_text` is
  the 5x7 bitmap fallback behind it: monospaced, one weight, no antialiasing. An app that draws text
  with `gfx::draw_text` looks like a terminal, which is what happened to the first real app.
  Under `font::` there is a fixed-point layer (`shape::layout_*`, the glyph atlas) that keeps 1/256 px
  because the atlas bakes each glyph at the subpixel phase it will be drawn at; a module there says
  so in tests/one_text_path.test.js with its reason. An app never needs it: if you are typing
  `* 256` next to a text call, you are in the wrong layer.
- **Fonts and RTL**: the kit draws text from shipped subset fonts with real metrics, kerning and
  ligatures, and Arabic shaping comes from a joining table for the shipped Amiri subset. Complex
  scripts outside those subsets, and system font fallback, are not supported. The ordinary text call
  is `gfxtext` (`engine/gpu/gfxtext.ruu`): `gfxtext::load(bytes)` takes a font's bytes - an embedded
  font module decoded, `binary::base64_decode(font_data::font_b64())` the way `examples/kit-demo-ar`
  does it - and returns false, leaving the face unloaded, if the bytes are not a usable font. After
  that, `gfxtext::text(&mut canvas, s, x, y, scale, color)` takes exactly the arguments
  `gfx::draw_text` takes and shapes a string through the same shaper the kit uses, at 7 * scale
  pixels per em, starting at the box's left edge on the baseline: a right-to-left string is measured
  and drawn right-anchored at x plus its width, a left-to-right one drawn from x. ONLY WITH NO FACE
  LOADED does it call the bitmap font, so a program that never loads a face draws what it drew
  before and one that loads a face never gets the bitmap back. `gfxtext::loaded()` reports the state and `gfxtext::unload()` clears it.
- **Home-screen widgets** are supported for an APK. They are built but not yet verified on a
  device (docs/ANDROID_PLATFORM.md, "Home-screen widgets: built, not yet verified on a device").
- **Not there yet**: push notifications, Play Store bundles beyond
  the AAB that `ruu build android --type=release-aab` produces, JNI beyond the wrapper, general
  (non-int64) concurrency payloads and a scheduler behind `await`, and a general text-input widget.
  `process::` can start child processes; concurrency inside a program is in the bullet above.

## 9. A worked example

`examples/todo-app/` is a small but real app: three screens (list, add, about), a todo list you
tap to toggle, buttons, keyboard text entry on Android, and persistence to a file. What it is
verified to do, and where:

- `node bin/ruu.js run examples/todo-app/main.ruu --cap=env` - host-verified. Outside the Android
  wrapper the app prints a deterministic selftest and exits: the list state, a toggled line, the
  encode/decode round trip and the removal count.
- `node bin/ruu.js test examples/todo-app/main.ruu` - host-verified: four logic tests.
- `node bin/ruu.js build android examples/todo-app/main.ruu --package=dev.ruu.todoapp --name="Ruu Todo"
  --version-code=1 --out=out` - host-verified to produce `out/dev.ruu.todoapp-debug.apk` on a machine
  with zig and the Android SDK and build-tools installed, which a fresh clone does not have. It has
  not been installed here: the APK is built, not run. Install it in an emulator before you claim
  more.

`tests/ai_guide.test.js` runs every command in this section, so the guide cannot drift away from
the tree. Read the app after `examples/kit-demo/kitdemo.ruu`: the demo shows every widget, the
todo app shows how the pieces fit in an app you would ship.
