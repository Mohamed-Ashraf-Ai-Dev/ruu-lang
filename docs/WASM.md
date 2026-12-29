# Native rendering on the wasm backend

A program can draw its own pixels and be driven by the host, with no JavaScript in the program
itself. A software rasterizer written in Ruu draws into one framebuffer. The host page copies
that buffer to a canvas and sends pointer and key events by calling exported functions.

Build a page with:

    ruu build app.ruu --backend=wasm --target=html -o out

`out/program.html` is one file: the program as WebAssembly (base64), and a small script that
loads it, copies the framebuffer to a canvas and forwards events. Nothing else is in the page.

Two canvases can be in that page, and they are not interchangeable. `#screen` is the surface the
host copies the software rasterizer into; on a program that does not use that path it stays at its
default 300x150 and hidden. `gl::start` creates and appends its own canvas instead, so a gl
program draws on a canvas that is not `#screen`. When you go looking for your pixels, read the
canvas your program created: `document.querySelector('canvas:not(#screen)')`, or the element
`gl::start_in` mounted for you.

## export fn

```ruu fragment
export fn pointer_down(x: int32, y: int32) { }
```

`export` before `fn` exposes the function to the host under its own name. Parameters and result
must be int32, uint32, bool, int64 or float64 (a function with no result is fine). Anything
else is a located error. Only the wasm backend builds export fn; the llvm and js backends refuse it with a located error
(on js it would otherwise be an ordinary function that nothing calls).
`ruu run` ignores the word and runs main as usual.

A program with an export fn is built as a reactor: the host calls `_initialize`, then
`ruu_main` once (that is your `main`), and the exports stay callable afterwards. Output is
flushed after every call.

The page calls these exports when they exist:

- `frame(ms: int32)` on every animation frame, with the page's time in milliseconds
- `pointer_down(x, y)`, `pointer_move(x, y)`, `pointer_up(x, y)` in framebuffer pixels. A mouse
  sends `pointer_move` whether or not a button is down, so a program that only cares about drags
  keeps a "pressed" flag (a touch or pen moves only while pressed)
- `key_down(code: int32)` with the DOM `keyCode`, not a character: letters arrive as the upper
  case codes 65..90 whatever the shift state, digits as 48..57, Enter 13, Backspace 8, Escape 27,
  the number pad as 96..111, `-` `=` `.` `/` as 189, 187, 190, 191. The shift state is not passed.
  Typed text from the main keys is therefore lower case unless the program uses another source.

Inside the program an export fn is an ordinary function: `main` and other functions may call it,
and under `ruu run` it runs like any other, so a sequence of events can be replayed on the
interpreter and its picture compared (`fb_hash`) with the page's.

## wasm:: functions

A Ruu program has no module-level variables, so the runtime keeps state for exports.

- `wasm::fb_init(w, h)` makes the framebuffer: contiguous RGBA8 bytes, 1 to 16777216 pixels, all
  zero. Calling it again gives a new cleared buffer of the new size; memory is not freed, so the
  buffer is reused whenever the new size fits in the one already allocated (a program may call it
  on every event without growing). The page reads the size once, after `main`, and keeps it.
- `fb_width()`, `fb_height()`, `fb_ptr()` (address in linear memory, 0 under `ruu run`). Before
  `fb_init` they return 0.
- `fb_set(x, y, rgba)`, `fb_get(x, y)`, `fb_fill(rgba)`, `fb_rect(x, y, w, h, rgba)`: pixels are
  uint32 0xRRGGBBAA. Writes outside the buffer are ignored; `fb_get` outside gives 0.
- `fb_blend(x, y, rgba)`: source-over, integer arithmetic, same result everywhere.
- `fb_hash()`: FNV-1a 64 over width, height and the pixels, as int64. It is the same on
  `ruu run`, llvm and wasm, so a picture can be checked without a browser.
- `state_i(slot)`, `state_set_i(slot, v)`, `state_f(slot)`, `state_set_f(slot, v)`: 4096 slots of
  int64 and of float64, zero at start.
- `arr_new(n)` gives a handle to a zeroed int64 array, `arr_len`, `arr_get(h, i)`,
  `arr_set(h, i, v)`: at most 1024 arrays of 16777216 values, never freed.

Drawing and reading the framebuffer (`fb_set`, `fb_get`, `fb_fill`, `fb_rect`, `fb_blend`, `fb_hash`)
before `fb_init` is a located runtime trap, as is a state slot or array index outside its range, a
handle that is not a live array, an array of more than 16777216 values and a 1025th array. The
state and array functions do not need `fb_init`. The messages are the same on `ruu run`, llvm and
wasm. `arr_new`, `arr_len`, `arr_get` and `arr_set` take and return int32 handles and indexes with
int64 values; a state slot holds an int64, so a handle is stored with `as int64`.

```ruu
fn main() {
  wasm::fb_init(4, 2);
  wasm::fb_fill(0x000000ff);
  wasm::fb_rect(1, 0, 2, 2, 0xff0000ff);
  print(to_string(wasm::fb_get(0, 0)));
  print(to_string(wasm::fb_get(1, 1)));
}
```

```text
255
4278190335
```

## A full example: examples/gfx

`examples/gfx/gfx_fb.ruu` is the gfx rasterizer (shapes, anti-aliased circles, a bitmap font,
clipping, buttons) with its pixel storage on `wasm::fb_*`. `examples/gfx/gfx_app.ruu` is a live
screen built on it: the count lives in state slot 0, the held button in slot 1, and the Ui is
rebuilt on every event. Build it with

    ruu build examples/gfx/gfx_app.ruu --backend=wasm --target=html --out=app

and open `app/program.html`. When a page has an export fn, the Arguments, Input and Run controls
are hidden and the program starts by itself.

### Three more apps

`calc_wasm.ruu` (a calculator), `todo_wasm.ruu` (a todo list) and `pad_wasm.ruu` (a drawing pad)
are pages built the same way. Each is a thin file of `export fn` wrappers around a `*_live.ruu`
module, whose logic is the same as the struct-based `calc_app.ruu`, `todo_app.ruu` and
`pad_app.ruu` that run on any backend. Between events the state lives in slots and arrays: the
calculator in slots 0 to 6, the todo list's items and entry in two arrays (text as character
codes), and the pad's picture in the framebuffer itself, which is saved to an array only while the
toolbar is redrawn. `tests/gfx_wasm_apps.test.js` plays a script of real mouse and key events into
each built page in headless Chrome and replays it on the interpreter; the canvas must equal
`fb_hash` at every checkpoint. A full app takes minutes, so the test can be split:
`RUU_LIVE_APPS=calc,todo` picks apps, `RUU_LIVE_FROM`/`RUU_LIVE_TO` pick a 1-based checkpoint
range and `RUU_LIVE_MAX_OPS` caps how many script operations are replayed. Each split run proves
the checkpoints it covers; it is not a single-pass proof of the whole script, and the test name
says so.

## Limits

- No strings, structs or Vecs cross the host boundary, only scalars.
- The js backend does not implement `wasm::` (it refuses it by name). The llvm backend does: a
  native program has the same framebuffer in memory (`fb_hash` gives the same number as on
  `ruu run` and wasm) but nothing shows it. Only `export fn` is wasm-only: the js backend refuses it.
- The page runs the program on the main thread: an endless loop freezes the tab.
- There is no file system in the page.
- No C libraries: `img::` and `text::` are refused at build time by name, with the reason, because
  a wasm module cannot call into a native archive. The llvm backend is where they live.
