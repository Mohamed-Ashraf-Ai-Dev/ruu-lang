# Ruu for an AI agent

This guide is written for a model that has never seen Ruu and has to build a real app in it. Read
it top to bottom once (about fifteen minutes), then keep it open while you write. Every command in
here is run by `tests/ai_guide.test.js`, so the guide cannot drift away from the tree.

Nothing here is aspirational: where something is not verified, it says so.

## 1. What Ruu is

A small statically typed language: ownership and borrow checking at compile time, no garbage
collector, no null, `?T` and `Result<T>` for absence and failure. The compiler is JavaScript and
runs on Node 20+ with no install step and no network. It has its own IR and optimizer and three
real backends:

| backend | produces | needs |
|---|---|---|
| `js` (default) | `program.mjs` + `ruu-runtime.mjs`, runs on Node 20+ | nothing |
| `llvm` | a native binary through zig | a zig toolchain |
| `wasm` | a `.wasm` module + a Node harness | a zig toolchain |
| `android` | a signed debug APK, built with the SDK's build-tools | the Android SDK |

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
10. `docs/ANDROID_PLATFORM.md` - project fields, the APK, the wrapper, permissions, verification.

Then `docs/GRAMMAR.md` if you want the grammar itself, and `docs/CAPABILITIES.md` for what the
compiler refuses and why.

## 3. One-page syntax cheat sheet

```ruu
fn add(a: int64, b: int64) -> int64 { return a + b; }   // free function
fn main() { print(to_string(add(2, 3))); }               // entry point

let x = 41;            // immutable binding
var y: int64 = 0;      // mutable
y += 1;                // compound assignment
x as int64             // explicit cast; there are no implicit narrowing casts

if x > 0 { ... } else if x == 0 { ... } else { ... }
while y < 10 { y += 1; }
for i in 1..n { print(to_string(i)); }                   // 1 .. n-1
for v in items { print(to_string(v)); }                  // iterate a collection
loop { break; }                                          // unconditional loop

match v {
  0 => print("zero"),
  1 | 2 => print("small"),
  n if n < 0 => print("negative " + to_string(n)),
  _ => print("other"),
}

struct Point { x: int64, y: int64 }
impl Point {
  fn new(x: int64, y: int64) -> Self { return Self { x: x, y: y }; }
  fn len2(&self) -> int64 { return self.x * self.x + self.y * self.y; }
  fn move_by(&mut self, d: int64) { self.x += d; }
}
let p = Point::new(3, 4);   print(to_string(p.len2()));

enum Shape { Circle(int64), Rect(int64, int64), Empty }
match s { Shape::Circle(r) => ..., Shape::Rect(w, h) => ..., Shape::Empty => ... }

let maybe: ?int64 = some(5);                             // optional
if maybe != none { print(to_string(maybe ?? 0)); }        // ?? is "or this default"
let name: ?string = none;

fn parse(s: string) -> Result<int64> {
  if s == "" { return Err("empty"); }
  return Ok(1);
}
match parse("x") { Ok(n) => print(to_string(n)), Err(e) => print(e) }
let n = parse("x")?;                                     // ? propagates Err unchanged

let v: Vec<int64> = Vec::new();
v.push(1);  let n = v.len();  let first = v.get(0) ?? 0;
let s = "text";  let joined = a + b;                     // + on strings copies
let h = string::byte_len(s);  let up = string::to_upper(s);

extern "C" fn ruu_gfx_swap() -> int64;                   // a native symbol from the host
unsafe { ruu_gfx_swap(); }                               // calling it needs unsafe
extern "js" fn log(s: string);                           // a JS host function (js/wasm)

shield let key = crypto::random_secret(32);              // wiped when the scope exits
import gfx;                                              // a module root (ruu.json "modules")
```

Conventions that surprise people:

- `print(x)` prints a line and takes a string; convert with `to_string(...)`.
- There is no implicit truthiness: write `if n != 0`, not `if n`.
- `&T` borrows, `&mut T` borrows mutably, and the borrow checker rejects aliasing at compile time.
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
| `math` / `fmath` | integer and float maths, `pow`, rounding, `min`/`max` |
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
`scene`, `tween`, `particles`, `physics2d`, `collide`, `sound`, `channel` (Android services:
`gps`, `notify`, `share`, `clipboard_get/set`, `perm_request`, `pick`), `web`, `reactive`.

### Minimal canvas app (the smallest thing that draws)

```ruu
import gfx;
extern "C" fn ruu_gfx_blit(x: int64, y: int64) -> int64;
extern "C" fn ruu_gfx_swap() -> int64;
extern "C" fn ruu_gfx_sleep(ms: int64) -> int64;

fn main() {
  var c = gfx::new_canvas(1080, 2400);
  gfx::clear(c, gfx::rgb(24, 28, 40));
  gfx::draw_text(c, "hello", 40, 80, 4, gfx::rgb(235, 240, 250));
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
  kit::add(&mut content, kitbutton::button("Add", 2, kit::fill(1), kit::fixed(56), &kitbutton::default_style()));
  var st = kitbutton::new_state(24);
  kitbutton::register(&mut st, 2, kitbutton::default_style());
  // Draw the tree every frame and feed touch::poll() events into the widgets; see
  // examples/kit-demo/kitdemo.ruu for the full loop (layout, scroll, hit testing, redraw).
}
```

The full loop - layout the tree, draw it, poll `touch::poll()`, hand each event to
`kitscroll::on_event` and `kitbutton::on_event_in`, then `kitbutton::take_tapped` - is in
`examples/kit-demo/kitdemo.ruu`. Copy that shape; do not invent your own event plumbing.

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

```
my-app/
  ruu.json        name, package, version, versionCode, entry, icon, permissions, minSdk,
                  targetSdk, fullscreen, orientation, sign, modules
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
  On launch it shows a report gate with three buttons; `am start -n <pkg>/dev.ruu.app0.MainActivity
  --es ruu_mode program` starts the program directly without a tap (see `docs/ANDROID_PLATFORM.md`).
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
| `let a = 1; a = 2;` | `cannot assign to an immutable binding` | `var a = 1;` |
| two live `&mut` to the same value | a borrow error naming both uses | end the first borrow, or use one at a time |
| using a value after moving it | `use after move` | borrow (`&x`) or clone explicitly |
| `s + n` with `n: int64` | `operator '+' cannot be applied to string and int64` | `s + to_string(n)` |
| an import that is not in a module root | `E0401`/`E0402`: cannot read module file | add the directory to `ruu.json` `"modules"` or pass `--module-root=` |
| `fs::read` outside the root | `fs::denied` at run time | `--fs-root=<dir>` |
| `os::env` with no capability | `os::denied` at run time | `--cap=env` |
| `net::get` to an unlisted host | `net::denied` at run time | `--net-allow=host` |
| calling `extern` without `unsafe` | `extern calls need unsafe` | wrap the call in `unsafe { }` |
| `secret` used as `bytes` | `E0200: expected secret, found bytes` | `crypto::secret_from_bytes(b)` |
| integer overflow | runtime trap `[std]` naming the operation | use a wider type or check first |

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
  `sqlite` is available as a module; treat it as host-verified only until you run it on a device.
- **Network**: `net::` is HTTP only and only to hosts you allow at build time. There is no TLS
  client for arbitrary hosts in the `js` backend, and Android network use is not verified here.
- **Android services**: `channel::call` gives `gps`, `notify`, `share`, `clipboard_get`,
  `clipboard_set`, `perm_granted`, `perm_request` and `pick` (file picker) through the wrapper.
- **Sound**: `sound` and `webaudio` play files; the Android path goes through the wrapper's
  MediaPlayer.
- **Fonts and RTL**: the kit draws text from shipped subset fonts with real metrics, kerning and
  ligatures, and Arabic shaping comes from a joining table for the shipped Amiri subset. Complex
  scripts outside those subsets, and system font fallback, are not supported.
- **Not there yet**: background services, widgets on the home screen, push notifications, Play
  Store bundles beyond the AAB path in `docs/DISTRIBUTION.md`, JNI beyond the wrapper, threads
  inside a program (the language is single-threaded; `process::` can start children), and a
  general text-input widget.

## 9. A worked example

`examples/todo-app/` is a small but real app: three screens (list, add, about), a todo list you
tap to toggle, buttons, keyboard text entry on Android, and persistence to a file. What it is
verified to do, and where:

- `node bin/ruu.js run examples/todo-app/main.ruu --cap=env` - host-verified. Outside the Android
  wrapper the app prints a deterministic selftest and exits: the list state, a toggled line, the
  encode/decode round trip and the removal count.
- `node bin/ruu.js test examples/todo-app/main.ruu` - host-verified: four logic tests.
- `node bin/ruu.js build android examples/todo-app/main.ruu --package=dev.ruu.todo --name="Ruu Todo"
  --version-code=1 --out=out` - host-verified to produce `out/dev.ruu.todo-debug.apk`. It has not
  been installed here: the APK is built, not run. Install it in an emulator before you claim more.

`tests/ai_guide.test.js` runs every command in this section, so the guide cannot drift away from
the tree. Read the app after `examples/kit-demo/kitdemo.ruu`: the demo shows every widget, the
todo app shows how the pieces fit in an app you would ship.

Read it after `examples/kit-demo/kitdemo.ruu`: the demo shows every widget, the todo app shows how
the pieces fit in an app you would actually ship.
