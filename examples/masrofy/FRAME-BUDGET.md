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

Steady: 2812970 us over a 60-frame report that still included the entry frame. Corrected, entry frame
excluded: (2812970 - 252397) / 59 = 43399 us a frame, of which the shadow region is 22 per cent. The
classes of that report cannot be separated after the fact because measure was counted inside textdraw;
the device table with separated classes comes from the run on the fixed instrument.

## What the frames are doing

- The statistics screen paints continuously with nothing happening: 191 frames back to back at 52 to
  63 ms intervals, identical work counters, one tap at the start and `input 0` on every frame after it.
  The loop paints only on `need_draw` or `present_only`, and `tick()` clamps every animation to its end
  value. **Open:** which of the two asks for the frame. Each frame line now prints `ndsrc` and `ev`.
- The shadow region is a composite of cached masks, not a rebuild: `hits=180 builds=3` over 60 frames,
  5163 blended spans a frame, 209075 pixels a frame. **Open:** whether one span per run of equal mask
  cells instead of one per cell is worth taking; it changes no pixel.
- Home screen steady remainder is 93566 of 172474 us, **54.2 per cent unnamed**. This is the largest
  unmeasured share in the app and it is the least understood screen. Open, not chased.
- Two options that change the picture are prepared and not built: fewer blur taps, and a quarter grid.
  Both need a side-by-side on the statistics screen, dark and light, with the milliseconds beside each,
  and both wait for the user.
