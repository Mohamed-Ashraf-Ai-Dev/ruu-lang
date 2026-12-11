# Masrofy frame budget: what is measured, by what, and what is not

Every number here names its machine, its grid and its build. A number without those three is not a
result. Numbers marked **open** have no measurement yet; they are listed so the launch work finds them
instead of rediscovering them.

## The instrument

`examples/masrofy/stamps.ruu` puts one clock pair around each region of the shipped draw path and prints
the frame total with every region beside it. Rules it keeps:

- One pair per region per call, never inside a loop; the flag is read once into a local.
- The steady report describes steady frames only. `steady_begin()` clears the counters after the entry
  report is printed, because the frame that opens a screen pays for every cold cache and is ten to
  seventy times the frames after it.
- A class that is contained in another is never added to it. `measure_in_draw_us` and `charttext_us` are
  inside `textdraw_us`; they are printed so their share can be named, not summed.
- The columns sum to the total exactly. A residual is printed, never distributed.
- The instrument's own cost is measured, not assumed: `stampcost.ruu` prints 53 ns for one clock pair,
  and a frame takes about 79 of them, so about 4 us of a 47 ms entry frame.
- Noise floor: four host builds of the same entry frame span 140667 to 144101 us, 2.4 per cent. Any
  difference smaller than that is not a result.

Shadows are built on **half the logical grid** (`main.ruu` sets `gfx::shadow_scale(1)` at startup, and
`framebench.ruu` now sets the same). A shadow figure measured at any other grid is a different program.

## Host harness, x86, half grid, statistics screen

`framebench` screen 1, 60 steady frames after the entry frame, one binary:

| region | us/frame | share |
|---|---|---|
| textdraw (of which measure_in_draw 81.8, charttext 131.8) | 381.8 | 27.0% |
| shadow | 683.5 | 48.4% |
| fill | 93.9 | 6.6% |
| chart (shapes only) | 75.1 | 5.3% |
| measure (standalone) | 0.0 | 0% |
| remainder, unnamed | 178.0 | 12.6% |
| **total** | **1412.3** | |

Entry frame, one frame: total 47182 us = textdraw 14079 + shadow 32719 + fill 93 + chart 74 + remainder
217. The shadow is 69.4 per cent of it, and the three card shadows are built on it.

The chart including its labels is 10.6 per cent of a steady frame. The chart is not the cost of this
screen.

## Emulator, APK a80dddef..., run 48706397025, half grid

Entry frame on the statistics screen: 252397 us, shadow 149278 of it, 59.1 per cent, the largest single
region. Three shadow builds, about 50 ms each including the composite.

Steady: the stamps reports from the device before `99b4f3fb` are not a split of the paint at all. The
frame clock was read after the blit and the swap, so the total was paint plus upload while every region
was paint only, and the difference printed as an "unnamed remainder". On this screen that was 17 ms of
upload in a 38.7 ms average: the 49 per cent remainder was mostly the upload, not unnamed drawing. The
same run's own frame line, read by the fixed summariser, gives the honest shape of a steady statistics
frame on the emulator: **paint p50 19 ms, blit about 17 ms, 218 frames, one frame over 100 ms and that
one is the entry frame**.

Every device "remainder" quoted before `99b4f3fb` includes the upload and must not be read as drawing
work. Host harness remainders are unaffected: there is no blit in that harness, so the 12.6 per cent
above and the home figure below are app drawing.

## The rule this screen cost us

**A frame request must be justified by a change.** `need_draw` set on a pass where nothing changed is a
defect in every branch that sets it, not only in the one that showed it first. There are seven places in
`tick()` that set it (transition, toast, ring, bars, theme, digits, scroll) and each of them now records
which one it was in `need_why`, printed on every frame line. `tickprobe.ruu` is the standing check: a
settled app must ask for no frame over 240 ticks, and every animation started from the middle must end
when the clock advances. Both pass on the host today, which is what makes the emulator's 183 tick-driven
frames a defect in the state or the delta rather than in the clamps.

## What the frames are doing

- The statistics screen paints continuously with nothing happening: 191 frames back to back at 52 to
  63 ms intervals, identical work counters, one tap at the start and `input 0` on every frame after it.
  The loop paints only on `need_draw` or `present_only`, and `tick()` clamps every animation to its end
  value. **Open:** which of the two asks for the frame. Each frame line now prints `ndsrc` and `ev`.
- The shadow region is a composite of cached masks, not a rebuild: `hits=180 builds=3` over 60 frames,
  5163 blended spans a frame, 209075 pixels a frame. Priced and not built: `spanmerge.ruu` merges runs
  of equal cells, 36104 blended spans to 3588 and 182 ms to 127 ms on one card with differing=0, a 10.1
  to 1 call reduction for 30 per cent of the composite. It waits behind the question below.
- **The upload is an engine cost with its own owner, not app work.** About 17 ms a frame on the
  emulator, paid because a frame was requested at all. If nothing requested frames while the screen is
  still, there would be no paint to optimise and no upload to pay for.
- Home screen steady remainder is 93566 of 172474 us, **54.2 per cent unnamed**, on the host harness,
  where there is no blit, so it is app drawing and not upload. This is the largest unmeasured share in
  the app and the least understood screen. Open, not chased. Its device figure has never been measured
  with a frame clock that stops at the paint, so the device number does not exist yet.
- Two options that change the picture are prepared and not built: fewer blur taps, and a quarter grid.
  Both need a side-by-side on the statistics screen, dark and light, with the milliseconds beside each,
  and both wait for the user.
