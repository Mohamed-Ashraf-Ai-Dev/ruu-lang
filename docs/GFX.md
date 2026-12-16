# gfx: a software rasterizer in plain Ruu

`examples/gfx/gfx.ruu` (`import gfx;`) draws into a `Canvas` of uint32 pixels, with no externs,
closures or function values, so it compiles with the interpreter, js and the llvm/wasm backends.

- Colors are `0xRRGGBBAA` (`rgba`, `rgb`, `red`, `green`, `blue`, `alpha`, `with_alpha`, `blend`).
- Shapes: `fill_rect`, `hline`, `vline`, `stroke_rect`, `line`, `fill_circle`, `ring`,
  `fill_round_rect`, `stroke_round_rect` (circles and rounded rects are anti-aliased).
- Clipping: `set_clip`, `clear_clip`. Everything goes through the clip rectangle and the canvas bounds.
- Text: `draw_text` is the FALLBACK, not the normal text call. It is a 5x7 bitmap font for ASCII
  32..126 (X11 misc-fixed 5x7, public domain) packed as 95 uint64 values: monospaced, one weight, no
  antialiasing, integer scale. For text a person reads, use `font` (compiler/stdruu/font.ruu):
  `font::from_bytes` for a TrueType face, then `font::draw`, `font::measure`, `font::wrap`,
  `font::line_h` - shaped, antialiased, in pixels, with `font::REGULAR` and `font::BOLD`. gfx cannot
  reach the shaper itself (it carries no imports by design), so the two live side by side, and
  `font::` falls back to this bitmap font when no face is loaded.
- Widgets are plain data: `Ui` holds `Label`s and `Button`s. `pointer_down`, `pointer_move` and
  `pointer_up` do hit testing (topmost button wins); `pointer_up` returns the clicked id or -1.
  `draw_ui` paints it.
- Output for tests: `checksum` and `ppm` (P3 text).

## Text: font::, and the subpixel layer under it

Draw text with `font` (compiler/stdruu/font.ruu). It is the one implementation of "draw a line of
text": `font::from_bytes` / `from_bytes_pair` for a face, then `draw`, `measure`, `wrap`, `line_h`,
in pixels, with `font::REGULAR` and `font::BOLD`. Every draw and every measurement in the standard
library goes through it, and tests/one_text_path.test.js fails on a new module that reaches the
shaper directly instead.

`gfx::draw_text` is the 5x7 bitmap fallback behind it, and `font::` uses it when no face is loaded.

Underneath there is a fixed-point layer, on purpose. `shape::layout_ltr` / `layout_rtl` place glyphs
in 1/256 px because a glyph origin is fractional, and the GPU atlas bakes each glyph at the
quarter-pixel phase the pen position implies (`text_gpu::phase_of`). Rounding the pen to whole
pixels before the atlas sees it would lose that phase: glyphs land up to half a pixel off and the
CPU and GPU renders stop being the same picture. So the boundary is:

  the subpixel layer (fixed point, 1/256 px)   shape::layout_*, shape::*_fp, shapedraw::draw_*_fp,
                                               glyphatlas, text_gpu::atlas_build, kittext's layout
                                               widths (which round up by rule)
  everything else (pixels)                     font::, shapedraw::*_px, kittext::measure's callers,
                                               every app

The names carry the unit. A change that moves a module across that line has to show
tests/widget_pixels.test.js (the kit's frame, pinned by checksum) and tests/glyphatlas_gate.test.js
(the atlas) green before it starts and after.

## Building a program that draws, on the host

`ruu build <prog> --backend=llvm --module-root=engine/gpu` is the whole command. gfx's framebuffer
on a host is `fb/shim_env.c`, and the build compiles and links it for you (cached under
`$TMPDIR/ruu-hostshim-<hash>/`, `-mcpu=baseline` so the object runs on another machine); `--link`
still overrides it when you want your own. Then run the program it wrote. On Android the wrapper
provides the framebuffer instead and there is nothing to link.

## The pixel seam

Only `new_canvas`, `px_get`, `px_set`, `px_fill_rect`, `plot` and the `Canvas` struct touch the
pixel storage. To draw into the wasm framebuffer, swap those for `wasm::fb_*` calls. The
framebuffer is contiguous RGBA8 bytes, so a little-endian repack in `px_set` may be needed.
On wasm, keep long-lived `Ui` data in the state/arr slots.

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
