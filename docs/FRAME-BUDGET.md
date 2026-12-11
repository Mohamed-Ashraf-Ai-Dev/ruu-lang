# Frame budget: how the three numbers are measured

Speed on a phone is three numbers, not one. This page is the method behind them: what is measured,
on what, what each number includes, and how to repeat it. The numbers themselves live in the run's
artifact (`android-perf`), never here, because a number copied into a document stops being a
measurement and becomes a claim.

## The bar

| what | bar | judged on |
| --- | --- | --- |
| first frame after the tap | under 1000 ms | the app's own share on the emulator, the total on a phone |
| a frame while a list scrolls | the panel's interval (16.67 ms at 60 Hz, 8.33 ms at 120 Hz) | p95 over a 10 s scroll |
| rebuild after a filter change | the panel's interval | the mean of ten rebuilds, with the min and max |

The frame budget is the panel's interval, read off the device (`dumpsys display`), never assumed. A
120 Hz phone makes 8.33 ms the bar.

p95, not the average: one 30 ms frame in 600 is not something a person sees, and an average hides
the tail that is. The run prints p50, p95, p99, max, and how many frames went over the budget.

Cold start is split because the emulator is not a phone: process start, ART, native library load
and a software-rasterised first frame are the platform's, and a verdict on the whole of it would be
a verdict on the emulator. So the run records both the platform's own `am start -W` TotalTime and
the app's own share (`main()` entry to the first presented frame, the app's `perf build` line), and
the emulator verdict is on the share.

This page used to carry a cold-start figure here (747 / 899 / 981 ms min / median / max over three
runs, for an app it described as "a bare Ruu app that draws one line" while the harness it measured
is a 719-row list). It is gone, and the reason is the one this page already states: a number copied
into a document stops being a measurement and becomes a claim. That figure carried neither the
image nor a settle time nor a run count, and two runs of the same image with the same APK differed
by 2x - 1898-3374 ms for a 700-byte app measured while Google Play services was still indexing
after boot, 1048-1270 ms for the same app after a 90 s settle. A cold start is now measured by
`tools/emu-startup.sh` (workflow `android-startup`), which records the whole path from the
platform's own `am_proc_start` to the first frame the app presents, in stages, on four apps, and
writes every number to the run's artifact with the logcat it came from. Its rule: no emulator
cold-start number without its settle time and its run count beside it.

## The spread of the number itself

Unchanged code, two runs, same emulator: project moved 101 ms, splash 319 ms, perf 561 ms,
perf-splash 391 ms. Both runs are the same four APKs built from the same tree on the same image
(API 30 google_apis x86_64, SwiftShader), five cold runs each, 90 s settle after install, driven by
`tools/emu-startup.sh`.

| app | run 48825028476 | run 48827882453 | moved |
| --- | --- | --- | --- |
| project, draws once, no splash | 5 runs, median 1133 ms, range 953-1347 | 5 runs, median 1234 ms, range 1125-1372 | +101 ms (+9%) |
| splash, same source with a launch colour | 3 valid runs of 5, median 1443 ms, range 1203-1673 | 5 runs, median 1762 ms, range 1471-1847 | +319 ms (+22%) |
| perf, kit + font + 719 rows | 5 runs, median 1784 ms, range 1717-1982 | 5 runs, median 2345 ms, range 2146-2477 | +561 ms (+31%) |
| perf + splash | 5 runs, median 2190 ms, range 2048-2412 | 5 runs, median 2581 ms, range 2310-2640 | +391 ms (+18%) |

It is wide, and it is wider than most of what a cold-start change is worth. The two perf samples do
not even overlap (1717-1982 against 2146-2477). Nothing in the code changed between them, so the
difference is the machine: on perf, `onCreateEntry` moved 149 -> 290 ms and the first swap
1292 -> 1492 ms, which is the host being slower, not the app being slower. The first sample's splash
row is 3 valid runs of 5 for a different reason - two of those runs presented no frame at all, which
is the draw-once bug fixed in the commit after it - so that row's median is over three runs, not
five, and says so.

Two rules follow, and they are the bar for everything else on this page:

- a cold-start claim has to beat the spread for its app (561 ms on perf), or it is inside the noise
  and is not a claim;
- a comparison that matters is an A/B inside one run - both builds in the same job, interleaved -
  not two runs of the same workflow. Two runs of the same code can differ by 30%, which is larger
  than most changes anyone will propose.

## What runs

`examples/android-perf` is the harness app: a package list of 719 rows, two text leaves per row
(a name and a muted metadata line), an app bar and a footer, laid out by `kit` and drawn by the same
`kitdraw` + `kitfont` path a real app uses. It lays out and rasterises at the surface's own size and
presents with a 1:1 blit, so there is no upscale between the canvas and the screen. 719 rows is the
list an app lane measured, so the numbers are comparable with that app's.

`tools/emu-perf.sh` drives it: reads the panel, installs, runs three cold starts, then runs the full
protocol once with the platform's frame timeline captured around the scroll. `android-perf.yml`
builds the APK, boots the emulator, and runs the driver.

## What each line means

    perf shape   rows, canvas size, surface size, scroll viewport, font_ok, the two bars
    perf build   font_ms, layout_ms, frame1_ms, app_ms   <- app_ms is the cold-start share
    perf frame1 phase   the first frame's paint path, one number per phase
    perf phase   the same phases summed over the scroll frames and printed as a mean
    perf scroll  frames, mean, max, count over 8 ms and over 16 ms, and the burst-mean distribution
    perf cull    a control: the text draw over only the runs inside the viewport, and how many that was
    perf filter  ten filter changes: mean, min, max
    frames       the platform's per-frame timeline over the scroll window: p50, p95, p99, max, over budget

The phases are the paint path, in the order a frame draws them:

- `clear` the whole canvas
- `collect` collect the text runs and mute the leaves, so the bitmap font does not also draw
- `chrome_boxes` the app bar and footer through `kitdraw`
- `boxes` the list through `kitscrolldraw`
- `text` the shaped text through `kitfont`, analytic AA from outlines
- `blit` upload and present

`perf cull` is a control, not a feature: it draws the same frames with the same shaper and the same
clip, but only the runs whose rect intersects the viewport. It says what a viewport cull would buy
before anyone writes one. A phase number without it cannot tell "the text is slow" apart from "the
text is drawing rows nobody can see".

## Limits, stated plainly

- The emulator is not a phone. SwiftShader software-rasterises the surface, so the composite step
  is the emulator's cost and not the app's; the phases above are the app's own work and are what the
  run judges. A phone run is what confirms the composite.
- `time::now_millis` has 1 ms resolution. One frame cannot be timed to better than that, so the
  per-frame tail comes from the platform's frame timeline (`dumpsys gfxinfo framestats`, nanoseconds)
  and the app reports burst means of 60 frames, which is 0.017 ms per burst.
- The numbers are comparable across runs of this workflow on the same image, and across commits on
  that image. They are not comparable with a host run, and a host run is not evidence of anything
  except that the code compiles and the instrument works.

## Repeat it

    node bin/ruu.js build android examples/android-perf/main.ruu \
      --package=dev.ruu.perf --name="Ruu Perf" --version-code=1 --cap=env --out=out
    SHOTS=shots bash tools/emu-perf.sh out/dev.ruu.perf-debug.apk

or dispatch the `android-perf` workflow. On a host, with a native build of the same app and the
frame-buffer shim, the same protocol prints the same lines and paces nothing:

    RUU_ZIG=<zig> node bin/ruu.js build examples/android-perf/main.ruu --backend=llvm \
      --link=fb/shim_env.c --android-gfx --cap=env --out=/tmp/perfbuild
    SHIM_W=1080 SHIM_H=2400 /tmp/perfbuild/program

`PERF_FRAMES`, `PERF_WARMUP`, `PERF_CULL` and `PERF_FILTER_REPS` shorten a run so the instrument can
be validated before a full one is spent on it.
