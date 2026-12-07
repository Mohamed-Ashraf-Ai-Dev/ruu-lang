# studio - graphics and interaction, in Ruu

A live release dashboard: three metric cards with bars, a detail panel, a sparkline, and a tab
row of four buttons. Every pixel is drawn by Ruu's own software rasterizer (`gfx_fb`, the gfx
module with the pixel seam on the wasm framebuffer). No image is loaded and no HTML is drawn by
the page: the page only blits the framebuffer to a canvas and forwards pointer events.

Interaction is real, not decorative: clicking a card or a tab changes the selection, clicking
`theme` flips the palette, and each change repaints the whole frame.

```
+--------------------------------------------------------------+
| ruu studio   release dashboard                               |
| [ build 18.4s ====---- ] [ tests 48/48 ======== ] [ size 603K ==---- ]
| size - static, no libc                                       |
| selected card 3 of 3                                         |
| ~~~~~~~~~~~~~~~~~~~~ sparkline ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ |
| [build] [tests] [size] [theme]                               |
+--------------------------------------------------------------+
```

## Build and run

```sh
export RUU_ZIG=$PWD/zig/zig
node bin/ruu.js build apps/studio/main.ruu --backend=wasm --target=html \
  --out=/tmp/studio --module-root=examples/gfx
# /tmp/studio/program.html is one self-contained page; open it
/usr/bin/google-chrome --headless=new --no-sandbox --screenshot=/tmp/studio/shot.png \
  --window-size=800,900 --virtual-time-budget=5000 file:///tmp/studio/program.html
```

`--module-root=examples/gfx` is how `import gfx_fb;` resolves: the rasterizer is a library in
this tree, not a std module.

## How state works

Ruu has no globals, so state that outlives an event lives in wasm state slots, and every event
rebuilds the `Ui` and repaints from scratch:

| slot | meaning |
| --- | --- |
| 0 | selected card, 0..2 |
| 1 | the button held down at press time, -1 none |
| 2 | theme, 0 dark, 1 light |

`main` paints the first frame; the page calls the exported `pointer_down`, `pointer_move` and
`pointer_up` with canvas coordinates.

## Verified, with the click driven for real

Built on 2026-12-07 with the command above. Opened in headless Chrome, driven over the DevTools
protocol (`Input.dispatchMouseEvent` with real mousePressed/mouseReleased pairs, and
`getImageData` read back from the page's canvas), so these are values read out of the page, not
an event log:

| probe (canvas pixel) | before any click | after clicking the third card | after clicking `theme` |
| --- | --- | --- | --- |
| `card0_value` (30,84) | `44,62,104` selected fill | `32,35,46` unselected | `255,255,255` |
| `card2_rim` (320,90) | `32,35,46` no rim | `230,150,70` orange rim | `230,150,70` |
| `page_bg` (470,150) | `18,20,28` dark | `18,20,28` | `247,248,252` light |
| `panel` (100,170) | `32,35,46` | `32,35,46` | `255,255,255` |

So one click on the third card moved the selection (its rim appears, the first card's selected
fill goes away), and one click on `theme` repainted the page in the light palette. The
screenshots `before.png` / `after.png` in this report's attachments show the two frames; the
detail panel text reads `selected card 3 of 3` and `size - static, no libc` after the card click,
which is the state the pixels confirm.

What is not verified: touch input on a real device, and a click with a real mouse (the CDP events
are synthetic, though they go through the same DOM path as a real one). Frame rate is not
measured; the page repaints on events, not on a frame loop.

## Language gaps found here

1. **`draw_ui` paints the Ui background**, so it has to be drawn *before* anything else on the
   canvas. Drawing it last erases everything drawn earlier, silently: the frame renders with only
   the widgets visible. `examples/gfx/gfx_app.ruu` shows the working order (`draw_ui` then
   shapes) but the reason is not written down anywhere; this app's first build was blank for
   exactly this.
2. **No way to read a pixel back from the browser.** `px_get` reads the Ruu-side canvas, but the
   page's canvas has no Ruu-facing reader, so a self-check inside the app cannot confirm what the
   screen shows. Verification has to come from outside (a screenshot or the page's own
   `getImageData`), which is why the evidence above is a table of page pixels.
3. **State has to be threaded through wasm slots by hand.** There are no globals, so every event
   handler re-reads slots, rebuilds the `Ui` and repaints. That is workable but it is the reason
   `paint` takes `(selected, theme, pressed)` rather than reading fields of a live object.
4. The framebuffer is scaled by the page (a 480x320 canvas arrives as a 640x427 backing store), so
   any coordinate a test probes has to be scaled by `canvas.width / 480`. Not a language gap, but
   it is the kind of thing that makes a pixel probe read the wrong place and look like a bug.
5. `gfx`/`gfx_fb` are not std modules: `import gfx;` only resolves with `--module-root=examples/gfx`
   or a `ruu.json` `"modules"` entry. A first-time user of the graphics library hits this
   immediately.
