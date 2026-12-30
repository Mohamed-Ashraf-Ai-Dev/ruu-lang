# What the rendering suite still cannot see

Every test that renders runs at device pixel ratios 1, 2 and 3, or it declares here why it does not.
`tests/render_ratio_declared.test.js` enforces that: a test that launches a browser, installs a canvas
or GL host, or asks for a device scale factor must run the matrix from `tests/_render_ratios.mjs` or
carry one line naming the gap. This page is that list, kept in the same commit as the tests.

The reason each entry gives has to be an argument about the test's subject - why the ratio cannot
reach what it measures - and not a restatement that it passes at 1. Where a reason is thin, it says so
here rather than being worded more confidently.

## Runs the matrix (no gap)

| test | what it measures at 1, 2 and 3 |
| --- | --- |
| `tests/canvas_host.test.js` | the 94-check api_check page, both backends. 87 checks assert at every ratio; the seven that cannot are named by the fixture and required by the test. |
| `tests/canvas_host_dpr.test.js` | the host's ratio arithmetic itself - backing store, CSS box, composed transform, resize, reset. |
| `tests/gl.test.js` | every GL scene: the program's read-back is the same picture at each ratio, and the screenshot is the same picture once its coordinates are scaled. |
| `tests/gl_dpr_probe.test.js` | the GL surface's sizing, plus the two fractional ratios 1.5 and 1.25. |
| `tests/canvas_sink_pixels.test.js` | the batching sink against the reference sink, plus the fractional ratios. |
| `tests/wasm-pointer-dpr.test.js` | a click landing on the right framebuffer pixel. |
| `tests/backend-wasm-canvas.test.js` | framebuffer pixels and a pointer mapped through the canvas rect (its second test is a gap, below). |
| `tests/host_handles_events.test.js` | the event path: the composed transform and the pointer in the program's unit. |
| `tests/web_ui.test.js` | the ui demo's taps, typing and canvas taps (see the note on `ui_host` below). |
| `tests/reactive_web.test.js` | the DOM a reactive store writes, at three ratios. |
| `tests/wasm-reactor-resize.test.js` | a resize reaching the canvas and a tap mapping to a framebuffer pixel. |
| `tests/gl_wasm.test.js` | the offscreen scene's screenshot, in device pixels, at 1, 2 and 3 - the one place a wasm-only ratio defect shows. |

## Declared gaps

Each entry is one test file, the marker it carries, and what it cannot see.

- **`tests/backend-html.test.js`** - GAP. It loads a page to prove the shape of the artifact: the
  module, the boot record, the absence of a server. It reads the text the page printed, never a
  canvas, so there is no pixel for a ratio to change.
- **`tests/backend-wasm-canvas.test.js`** (second test only) - GAP. "gfx app page" compares the canvas
  with the interpreter's 240x280 picture; the canvas is the backing store, which is the logical size
  times the ratio, so above ratio 1 it compares two different sizes. It needs rewriting to compare in
  logical units, not a ratio run.
- **`tests/canvas_failure_control.test.js`** - INDEPENDENT. The pages fail in named ways (no output
  box, ready and silent, never ready, ran short) and the assertion is the classifier's verdict on the
  dump. No canvas is drawn.
- **`tests/canvas_host_release.test.js`** - INDEPENDENT. Release semantics on a stub: which listeners
  are removed, which blob URL is revoked, which font leaves the set. No page, no pixel.
- **`tests/canvas_pixeldiff.test.js`** - GAP. It asserts the js and wasm backends produce the same PNG
  for one scene at ratio 1. Backend agreement is not a ratio claim, and a defect both backends share
  passes it at any ratio; the same scene is run at 1, 2, 3 and 1.5 by `canvas_sink_pixels`.
- **`tests/canvas_sink_alloc.test.js`** - GAP. It counts buffers and ImageData over 100 frames at
  ratio 1. The buffer is device sized and keyed by the ratio, so a sink that reallocated only when the
  ratio changed would pass. Adding ratio 2 is the next case here.
- **`tests/chrome_launch_ceiling.test.js`** - INDEPENDENT. It proves the launcher's ceiling and its
  retry by wrapping `google-chrome` in a script that is slow or that fails; the page it loads is a
  static ready marker with no canvas and no pixels, so there is nothing for a ratio to change.
- **`tests/chrome_launch_outcome.test.js`** - INDEPENDENT. It proves the launcher's named failure - a
  binary that is not there, an endpoint that never answers. It loads no page.
- **`tests/game_physics.test.js`** - GAP. It compares physics numbers across backends. The browser
  page is built, not drawn.
- **`tests/gfx_wasm_apps.test.js`** - GAP. Three apps run at the driver's default ratio 2 and are
  compared against the interpreter's picture, not against themselves at another ratio, so a defect
  that only appears at 3 or at a fractional ratio would pass.
- **`tests/gl_wasm.test.js`** (read-back and cross-backend tests only) - GAP, and the reason is about
  what those tests compare rather than about the toolchain: each asserts that two runs AT THE SAME
  RATIO agree - wasm against js, WebGL1 against WebGL2, a texture through two paths. The ratio axis
  for the scenes themselves is `tests/gl.test.js`, which runs the same example sources through the js
  backend at 1, 2 and 3; this file adds that the second backend agrees, and that claim does not become
  truer by being made three times. Its screenshot test - the half that reads device pixels - runs the
  matrix, and that is the place a wasm-only ratio defect shows.
- **`tests/gl_wasm_host_release.test.js`** - INDEPENDENT. GL host release paths on a fake context.
  Nothing is drawn.
- **`tests/site/boot_wasm_wasi.test.js`** - GAP. It proves a wasm site's boot shim answers os::args,
  the clock and crypto::random_bytes from the page. The assertions are printed text.
- **`tests/site/canvas_prerender.e2e.mjs`** - GAP. It pins deviceScaleFactor 3 at every viewport it
  checks and asserts the canvas backing store is the viewport times 3, alongside the two DOM claims
  (the prerendered HTML carries no canvas, the document is no taller than the screen). So it proves
  the 3x path and never 1x or 2x, and its sizing assertion is an equality against 3 rather than a
  comparison across ratios: a defect that appears only at 1 or 2 would pass it.
- **`tests/site/fake_dom_canvas.test.js`** - INDEPENDENT. This is the site prerender, where a canvas
  is given a no-op 2d context on purpose. There are no pixels to depend on a ratio.
- **`tests/site/lab.e2e.mjs`** - GAP. It sets deviceScaleFactor 1 at every viewport and asserts DOM
  structure and text. It does render a WebGL canvas and a chart on a phone-sized page, so a defect
  that only appears on a scaled display is outside what it can see - a thin reason, and the honest fix
  is one more viewport at ratio 3.
- **`tests/site/selector_build.test.js`**, **`tests/site/selector_chrome.test.js`** - INDEPENDENT. They
  compare which nodes a selector matches, in a fake DOM and in a real one. Not pixels.
- **`tests/web/api.e2e.mjs`** - GAP. A site e2e that asserts DOM and text for the api example; a
  canvas on that page is not read back.

- **`tests/gfx_wasm_ramp.test.js`** - INDEPENDENT. It builds a coverage ramp for wasm, opens the page
  in Chrome and reads one pixel per coverage value. The rule under test is what the surface does with
  an 8-bit coverage value, and a device pixel ratio changes how many backing pixels a logical pixel
  has, not what the blend computes for a given coverage. The native ramp test pins the same 256
  values at ratio 1.

- **`tests/twin_pixels.test.js`** - INDEPENDENT. It draws the same three Arabic lines through
  `gfx::Canvas` on llvm and through `canvas::BufferSink` in a wasm page, and requires the two buffers
  to be equal at every one of 37,400 pixels. Both halves are drawn at the same explicit ratio 1, and
  the subject is whether the two surfaces composite coverage the same way: a ratio other than 1 would
  move the geometry in both halves, so the comparison would still be of the same two surfaces. Ratio
  handling is what the matrix tests above are for.

## What this list does not cover, found while writing it

- **The `ui`/widgets canvas is not ratio-aware at all.** `compiler/backend/ui_host.js`'s `cv_create`
  sets `c.width = w` and never composes the device pixel ratio, so a widgets canvas draws at logical
  resolution and the browser upscales it: on a 3x phone it is a blurry picture. That is why
  `tests/web_ui.test.js` cannot go red on a ratio defect - the path it drives has no ratio to get
  wrong - and it is a second canvas path beside `canvas_host.js`, which does compose it. Named here,
  not fixed here.
- **The three pattern checks in `examples/canvas/api_check.ruu` are still ratio-blind.** A pattern
  paints a canvas at one bitmap pixel per user unit, and the pattern's source canvas is 10 times the
  ratio device pixels wide, so at 2x a ten-logical-pixel tile is twenty. Same unit mismatch as
  `draw_image` had before the canvas-units change; it belongs with that rule, not with this list.
