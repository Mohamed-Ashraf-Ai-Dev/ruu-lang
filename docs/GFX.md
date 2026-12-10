# gfx: a software rasterizer in plain Ruu

`examples/gfx/gfx.ruu` (`import gfx;`) draws into a `Canvas` of uint32 pixels, with no externs,
closures or function values, so it compiles with the interpreter, js and the llvm/wasm backends.

- Colors are `0xRRGGBBAA` (`rgba`, `rgb`, `red`, `green`, `blue`, `alpha`, `with_alpha`, `blend`).
- Shapes: `fill_rect`, `hline`, `vline`, `stroke_rect`, `line`, `fill_circle`, `ring`,
  `fill_round_rect`, `stroke_round_rect` (circles and rounded rects are anti-aliased).
- Clipping: `set_clip`, `clear_clip`. Everything goes through the clip rectangle and the canvas bounds.
- Text: a 5x7 bitmap font for ASCII 32..126 (X11 misc-fixed 5x7, public domain), packed as 95
  uint64 values. `draw_text`, `draw_text_centered`, `text_width`, `text_height`, integer scale.
- Widgets are plain data: `Ui` holds `Label`s and `Button`s. `pointer_down`, `pointer_move` and
  `pointer_up` do hit testing (topmost button wins); `pointer_up` returns the clicked id or -1.
  `draw_ui` paints it.
- Output for tests: `checksum` and `ppm` (P3 text).

## The pixel seam

Only `new_canvas`, `px_get`, `px_set`, `px_fill_rect`, `plot` and the `Canvas` struct touch the
pixel storage. To draw into the wasm framebuffer, swap those for `wasm::fb_*` calls. The
framebuffer is contiguous RGBA8 bytes, so a little-endian repack in `px_set` may be needed.
On wasm, keep long-lived `Ui` data in the state/arr slots.

### One framebuffer, and what a canvas is there

On the two framebuffer seams - `examples/gfx/gfx_fb.ruu` (wasm) and `engine/gpu/gfx.llvm.ruu`
(llvm) - the framebuffer is **one buffer per process, and it belongs to the program, not to the
canvas**. A `Canvas` there is geometry only: `w`, `h`, the clip rectangle, and on llvm the density
scale. Every `px_get` and `px_set` addresses that one buffer. So:

- a second `new_canvas` at the same size hands back the same buffer, and `new_canvas` fills it, so
  the second canvas erases the first one's drawing;
- a different size frees the buffer and allocates a new one, so the first canvas's pixels are gone,
  and the first canvas's handle now addresses the new size.

Two live canvases on those seams are one memory: a pixel written through one reads back through the
other. `examples/gfx/gfx.ruu`, the interpreted and js version, is not like this: its `Canvas` owns
its `px` vector, so two canvases there are two buffers. Same source, different aliasing. The
divergence is recorded in `conformance/MATRIX.md`, and `tests/gfx_fbseam.test.js` compiles
`tests/kit/fbseam.ruu` against each of them and holds the answer for both, so this paragraph cannot
drift away from the code.

## Limits

Canvas size is at most 8192x8192. uint32 arithmetic is checked, so values stay in range.
The llvm backend used to reject an `if` that ends a block whose value is read, which is why the
line loop below ends with `going = true;`. That refusal is gone on this tree: `gfx.ruu`,
`gfx_selftest.ruu` and `gfx_demo.ruu` all lower through the llvm code generator, and
`tests/gfx-backends.test.js` runs them to completion on llvm and wasm when zig is present. The
`going = true;` line is left as it is. The wasm::fb_* wiring lives in `gfx_fb.ruu` (`gfx_fb_demo`),
and `tests/gfx-backends.test.js` runs the library, selftest and demo to completion on llvm
and wasm, byte-identical to the interpreter (checksum, stdout and PPM).

Run: `ruu run examples/gfx/gfx_demo.ruu` (prints a checksum) or `... -- ppm > shot.ppm`.
