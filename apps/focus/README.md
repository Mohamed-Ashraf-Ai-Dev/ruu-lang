# focus

A pomodoro timer that runs in a browser page. Ruu draws every pixel into the wasm framebuffer; the
page only copies that buffer to a canvas and forwards the mouse. Tap **start**, the ring fills one
tick per minute, the clock counts down from 25:00, and the session count goes up when a session
finishes.

```sh
node bin/ruu.js build apps/focus/focus.ruu --backend=wasm --target=html \
  --module-root=examples/gfx --cap=args --out=out
open out/program.html
```

`--module-root=examples/gfx` is what resolves `import gfx_fb;` (the rasterizer in
`examples/gfx/gfx_fb.ruu`: shapes, rings, a bitmap font, buttons). `--cap=args` is needed because
`main` reads `os::args` to offer the replay below; without it the page prints `os::denied` and exits.

## What is proved, and by what

**In the browser, by a real mouse and four pictures** (`node apps/focus/page.mjs /downloads`): the
page loads in headless Chrome, the canvas is screenshotted, the start button is clicked at its own
framebuffer coordinates (106,572 → the canvas' scaled position), the page is screenshotted again,
two seconds of real time pass, a third screenshot, then a click on pause and a fourth.

| step | changed pixels |
|---|---|
| ready → running | 10900 |
| running → after 2 s | 2424 (the clock went 25:00 → 24:58) |
| after 2 s → paused | 11027 |

The four PNGs are `focus-1-ready.png` … `focus-4-paused.png`. I looked at all four before this
claim: the ready shot says `25:00 / ready / start` with the ring empty, the running shot says `25:00 /
running / pause` in the accent colour, the third says `24:58 / running` (two seconds of the session
gone; the ring's first tick fills at 25 s, one tick per 25 s, so it is still empty there), and the
fourth says `24:58 / paused / start`. The middle of the first version of this app was blank - `draw_ui` fills
the canvas with the theme background, so it has to be drawn first and the ring and clock on top of
it; drawn the other way round the widgets' fill covered them, and the timer looked frozen because
nothing on screen represented time.

**On the interpreter, by the same event script** (`ruu run apps/focus/focus.ruu --module-root=examples/gfx --cap=args -- replay`):

```
cp0 remaining 1500000      (25:00, ready)
cp1 running 1              (the start click)
cp2 remaining 1440000      (after advance(60000), 24:00)
cp3 remaining 1140000      (after advance(300000), 19:00)
cp4 running 0              (the second click pauses)
```

`replay` calls the same `pointer_down` / `pointer_up` / `advance` the page calls, so the state
machine is the same code in both runs. `advance` is an export the page never calls; the page drives
`frame(ms)` from its own clock, which is why the browser leg is measured in real seconds and this
one in fixed milliseconds.

## The failure mode

If a click stopped reaching the app, or the ring and the clock stopped being drawn over the
widgets' background, the running shot would stop differing from the ready shot in the clock, the
ring and the status line - the 2424-pixel middle diff is the one that carries "it is counting", and
the 10900-pixel first diff is the one that carries "the click landed".

## Limits, stated

- **wasm + html only.** `export fn` is the wasm backend's alone: llvm refuses to build a file that
  has one, and the js backend refuses it too. This app is therefore one backend, and the proof is
  that backend plus the interpreter, which runs the same functions.
- No persistence: the session count lives in the page and is lost on reload. There is no filesystem
  in the page, so a saved count needs another path (an `extern "js"` call into localStorage, which
  this program does not have).
- The clock is the page's `requestAnimationFrame` clock. A tab in the background gets frames at a
  lower rate, so a long backgrounded session loses time: the timer counts frames it sees, not wall
  time.
- Text is the rasterizer's 5x7 bitmap font, so it is crisp and legible but not a real typeface. A
  browser page could draw real text through `canvas`; this app keeps every pixel in Ruu so the same
  code can be replayed outside a browser.
- One session length (25 minutes), no break timer, no notification when a session ends.
