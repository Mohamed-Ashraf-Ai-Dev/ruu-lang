# focus

A pomodoro timer in a browser page. Tap **start**, the ring fills as the session runs, the clock
counts down from 25:00, and a finished session goes on the count.

```sh
node bin/ruu.js build apps/focus/focus.ruu --backend=js --target=html --out=out
open out/program.html
```

Drawing is Canvas 2D through the `canvas` module; the page, the events and the animation frame are
the `web` module. **The type is the browser's own** - `system-ui` at real sizes, set with
`canvas::set_font` - because text a person reads is a real face.

The first version of this app drew with `gfx_fb::draw_text_bitmap`, the 5x7 fallback font, and it
looked like one. The rasterizer that has the real shaper is `font::`, and `font::` draws into
`gfx::Canvas` (`compiler/stdruu/font.ruu:215`), which is `engine/gpu/gfx.llvm.ruu` - llvm only, so a
page cannot use it and the page's real-text path is `canvas`. That is why this file imports `canvas`
and not `gfx_fb`.

## What is proved, and by what

**A real mouse, four pictures** (`node apps/focus/page.mjs /downloads`): headless Chrome loads the
page, screenshots the canvas, clicks the start button at its own coordinates, screenshots again,
lets two seconds of real time pass, screenshots a third time, clicks pause, screenshots a fourth.

| step | changed pixels at DPR 1 | at DPR 3 |
|---|---|---|
| ready → running | 9739 | 86337 |
| running → after 2 s | 2260 (the clock went 25:00 → 24:58) | 16774 |
| after 2 s → paused | 9571 | 92748 |

`node apps/focus/page.mjs /downloads <url> 3` captures at DPR 3, which is what a phone shows;
the DPR 1 capture is what a desktop browser draws.

I looked at all four before claiming this: ready reads `25:00 / ready / start` with an empty ring;
running reads `25:00 / running / pause` in the accent colour; the third reads `24:58 / running` with
a dot of the progress arc at the top of the ring; the fourth reads `24:58 / paused / start`.

**The arithmetic, by `ruu test`** (4 tests, no page): `clock` rounds up (1500000 → `25:00`,
1499000 → `24:59`, 61000 → `01:01`), `status_of` reads the four states, `progress` is bounded to
0.0..1.0 and half at half time, and the three buttons' hit rectangles contain their centres and not
their neighbours.

## Resolution and contrast

The canvas' backing store is **`W*dpr` by `H*dpr` device pixels** and its CSS box is **`W` by `H`**
(360x640), so on a phone at 3x every stroke is drawn at the screen's own resolution instead of being
stretched three ways.

**The app does none of that itself any more.** `canvas::create(360, 640)` now means 360x640 logical:
the canvas host keeps the backing store at `W*dpr` by `H*dpr`, pins the CSS box to `W` by `H`, and
composes the ratio onto the context after every `canvas::reset`. This app used to read
`canvas::device_pixel_ratio()`, create a `W*dpr` canvas, pin the CSS box and call `canvas::scale` in
every frame - correct, but it was every app's job, and the first app to forget it drew a soft,
stretched picture. That is now the host's job and this app carries no ratio at all: the capture below
is at DPR 3 with an app that never mentions the ratio, 1080x1920 device pixels behind a 360x640 CSS
box.

The first version of this app had neither: `canvas::create(360, 640)` gave a 360x640 backing store
*and* a 360x640 CSS box, no ratio was read, and on a 1080-wide phone every pixel was tripled. That is
what "very faded" looks like. The headless capture was taken at DPR 1, so the screenshots that were
sent showed the sharpest case, not the phone's.

The progress ring's track was `#232b44`: **1.31:1** against the `#0f1420` background, which is
decoration nobody can read. It is now `#55659a`, measured from the rendered pixels at **3.25:1**
(rgb 85,101,154 against rgb 15,20,32), and the secondary text went from `#7b87a8` (5.15:1) to
`#8b97b8` (6.32:1).

The `+5` and `reset` button surfaces were `#2a3350` - **1.48:1**, which the gate below found on its
first run, not a person. They are `#5b6aa3` now, 3.54:1.

## The gate

`sh apps/tools/gate.sh` runs the three measurements, each with a case that goes red:

- the capture harness **refuses to pick a device pixel ratio** (`page.mjs` exits 2 without one, and a
  DPR 1 capture prints that it is a desktop browser, not a phone);
- **contrast**: the colour census of a real capture, the dominant colour is the surface, and every
  colour over 0.3% of the frame must clear 4.5:1 as text or 3:1 as a graphic the program names
  (`--graphics=#hex`), with every ratio and margin printed. A generated low-contrast picture is
  refused; this app's capture passes;
- **text path**: a program that calls the bitmap fallback without a `// bitmap: <why>` marker on the
  line or the line before is refused. A fixture with an undeclared call fails; the five apps pass.

## The failure mode

If a click stopped reaching the app, or the clock stopped being redrawn, the running shot would stop
differing from the ready shot in the clock and the status line - the 2260-pixel middle diff is the
only thing carrying "it is counting", and the 9739-pixel first diff is the only thing carrying "the
click landed". A green first diff with a zero middle diff is exactly what the bitmap version showed
before its draw order was fixed.

## Limits, stated

- **A page, not a framebuffer.** The state lives in the page and is lost on reload; there is no
  localStorage in this app yet. The same program cannot be replayed on the interpreter, because
  `canvas` calls are `extern "js"` and `ruu run` stops at the first one - so the state machine is
  tested through the pure functions above rather than replayed end to end.
- One session length (25 minutes), no break timer, no sound, no notification when a session ends.
- The clock is `requestAnimationFrame`: a backgrounded tab gets fewer frames, so a long backgrounded
  session loses the time it did not see.
- The font is whatever `system-ui` resolves to on the machine, so the same page looks different on
  a Mac, on Windows and on a phone. That is the browser's normal behaviour, not a fallback.
