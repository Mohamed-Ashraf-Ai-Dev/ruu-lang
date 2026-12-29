# kit-ar: a kit app that draws Arabic at device pixels

The smallest app that shows the kit drawing shaped Arabic through a real face, at the screen's own
resolution. It exists so the picture can be re-taken in one build by anyone - a picture nobody can
re-take is a screenshot.

## What it draws

One card, two right-to-left lines: «العربية» at title size and «لا، شكراً» at body size. The second
line carries a lam-alef ligature and a tanween mark, which are the two things that are visible at a
glance to someone who reads Arabic and invisible to everyone else.

## Why it lays out in device pixels

A frame laid out at a fixed 360x640 and presented with an integer nearest blit - `k = sw / 360`,
`ruu_gfx_blit_rect(...)`, which is what the demos do - renders every glyph at 14 px and blows it up
three times on a 1080-wide screen. Latin survives that because its strokes are wide against the em.
Arabic does not: the joins and the marks ARE the fine detail, and nearest-neighbour turns a
one-pixel join into a three-pixel staircase. The same defect is what "quality of the drawing" means
on everything else.

So this app multiplies every design token by the same factor (`k3`) and gives the canvas the device's
own size, so the face is rasterised at 45 px body / 54 px title and presented 1:1.

**The kit has no logical-canvas constant.** `kittext::layout` takes `(w, h)` and the metrics take a
px size, so "the screen is 360 wide" is an app decision. The fix for the upscaling pattern is this
app pattern and the note in `docs/KIT.md`, not a change to `kit`.

## Build and take the picture

    ruu build examples/kit-ar/main.ruu --backend=llvm --link=<shim_env.o> --cap=args \
      --module-root=compiler/stdruu --module-root=engine/gpu --module-root=examples/kit-demo
    FB_DUMP=1 SHIM_FB_DUMP_PATH=/tmp/kit-ar.ppm SHIM_W=1080 SHIM_H=420 ./program

`tests/kit_ar_device_pixels.test.js` builds and runs it and asserts the two properties that matter:
the faces loaded (`font_ok=1 rtl_ok=1`), and the ink sits in the RIGHT half of the card, which is
where a right-to-left line anchored at the right edge lands.
