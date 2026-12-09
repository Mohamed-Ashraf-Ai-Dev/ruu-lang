# Web paths: defects and gaps found by the harness

Measured on 2026-11-29 against t14 + iter + forin-shadow, headless Chrome 390x844 at dpr 2.
Every defect listed here is fixed, and each keeps its regression test in `tools/webharness/tests/defects.mjs`
(a test marked `xfail` would be a defect still open; none is). Screenshots in `artifacts/shots/`.

## Defects

| ID | What | Where | Repro |
| --- | --- | --- | --- |
| UIH-1 (FIXED) | `ui_width()` returns 0 before anything has been appended, because `#ui:empty { display: none }` makes `clientWidth` 0. A canvas sized from `ui_width()` at the top of `main` is created 0 px wide. | `compiler/backend/ui_host.js` (`ui_width`), `compiler/backend/html.js` (CSS) | `defects.mjs`: "ui_width() gives a usable width before anything is appended" |
| UIH-2 (FIXED) | `cv_draw_image` assigns `img.src` and draws in `onload`, so the draw lands at an arbitrary later time: after a `cv_clear` that came later, and there is no way for Ruu to know when the image is on the canvas. Same code path leaks one `Image` per call. | `ui_host.js` (`cv_draw_image`) | "cv_draw_image draws synchronously enough to be cleared" |
| UIH-3 (FIXED) | `ui_clear(h)` detaches the children but their handles stay valid, so a later `ui_set_text(child, ...)` mutates a detached node and reports nothing. Silent no-op writes are the kind of bug a program cannot see. | `ui_host.js` (`ui_clear`, `el`) | "a handle to a removed element reports an error" |
| HTML-1 (FIXED) | An app page keeps its developer chrome: the `h1` with the file name, a `Restart` button, a 6 rem output box and `exit code 0`. Nothing about the page says "website". Evidence: `artifacts/shots/ui-demo.png`. | `compiler/backend/html.js` | "an app page has no developer chrome" |
| WASM-1 (FIXED) | The wasm page listens for `keydown` on `window` and never calls `preventDefault`, so arrow keys and space scroll the page while the app is running. | `compiler/backend/wasm_html.js` (`onKey`) | "keyboard events do not scroll the page under a wasm app" |
| WASM-2 (FIXED) | A wasm app cannot read the screen size or the device pixel ratio (no host imports), so the page upscales a fixed framebuffer with `image-rendering: pixelated`: 240x280 becomes 640 CSS px, 2.67x, on a 1280-device-px screen. Text and edges are blocky and ~500 CSS px of the page is empty. Evidence: `artifacts/shots/gfx-app.png`. | `wasm_html.js` (CSS + `runReactor`) | "a wasm app can draw at the screen resolution" |
| EXPORT-1 (FIXED) | `export fn` on the js backend built without a word and was never called: the function was emitted and nothing referenced or exported it. The js backend now refuses it at compile time with a located error (any `--target`); `export fn` builds only with `--backend=wasm`. | `compiler/backend/js.js` (`fn`) | `tests/export_fn_js_refusal.test.js` |

## Gaps (not bugs: things a website needs that do not exist yet)

1. **No timers or animation in the js/html host.** No `setTimeout`, `setInterval` or
   `requestAnimationFrame` host function, so the js path cannot animate, debounce, poll or do
   anything deferred. `export fn` does not fill the hole: the js backend refuses it (EXPORT-1).
2. **No async of any kind.** No `fetch`, no `XMLHttpRequest`, no `Promise`. Nothing can talk to
   a server.
3. **No storage, no location, no history.** No `localStorage`, `sessionStorage`, `location`,
   `history`, so no real routing and no persistence. The only routing possible today is a
   hash read through... nothing: there is no host call for it either.
4. **No input beyond click and text.** No key events, no scroll, no resize, no pointer move,
   no drag, no touch coordinates on DOM elements (canvas taps only).
5. **The JS boundary holds no references.** Allowed types are bool, string, int32, uint32,
   int64, float64, unit, and callbacks are `fn()` / `fn(string)` only (the checker says so:
   error E0901). Any library that returns an object needs a host-side handle table, and a Ruu
   module cannot add host functions: `compiler/backend/ui_host.js` is the only place they can
   exist, and it is one fixed file shared by every program.
6. **wasm has no host imports at all** (the llvm backend refuses `extern`), so a wasm app
   cannot call JS, read the canvas size, or fetch. Its only way in is the page's pointer and
   key forwarding.
7. **One page, one file.** `--target=html` emits a single `program.html` with everything
   inlined. There is no second page, no asset pipeline, no CSS file, no server mode. Images
   must be data URLs.
8. **Canvas 2D coverage in the JS host is thin**: fill/stroke rect, line, fill text, text
   width, clear, image. No arcs, paths, rounded rects, gradients, clip, transforms, stroke
   width, or text height. `std/gfx`/`gfx_fb` have more, but only for the framebuffer/wasm path.

## How this was checked

`node tools/webharness/runner.mjs` — 35 tests: pixel baselines (4), web defects (9, none xfail),
deltas m1 (4), harness selftest (7), the ui demo (6), wasm apps (5). Real Chrome, real mouse/touch/keyboard events, DOM and canvas
pixel assertions, full-page screenshots, console and request-failure capture.
