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

| step | changed pixels |
|---|---|
| ready → running | 9741 |
| running → after 2 s | 2262 (the clock went 25:00 → 24:58) |
| after 2 s → paused | 9580 |

I looked at all four before claiming this: ready reads `25:00 / ready / start` with an empty ring;
running reads `25:00 / running / pause` in the accent colour; the third reads `24:58 / running` with
a dot of the progress arc at the top of the ring; the fourth reads `24:58 / paused / start`.

**The arithmetic, by `ruu test`** (4 tests, no page): `clock` rounds up (1500000 → `25:00`,
1499000 → `24:59`, 61000 → `01:01`), `status_of` reads the four states, `progress` is bounded to
0.0..1.0 and half at half time, and the three buttons' hit rectangles contain their centres and not
their neighbours.

## The failure mode

If a click stopped reaching the app, or the clock stopped being redrawn, the running shot would stop
differing from the ready shot in the clock and the status line - the 2262-pixel middle diff is the
only thing carrying "it is counting", and the 9741-pixel first diff is the only thing carrying "the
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
