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

The first-frame row is a target, not a measurement. Nothing on this page meets it, and a single
emulator run cannot judge it: the run-to-run spread on the perf app is 561 ms, more than half the
bar (see "The spread of the number itself"). It is a design intention, not a requirement to spend a
week on, and one run either side of it says nothing about whether a change helped.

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

A second pair makes the same point with a commit that changed no code at all: two runs of the code
after the fix, differing only by a docs commit (5f96671 against 3a68e3d), moved project
1052 -> 902 ms, splash 1249 -> 977 ms, perf 2106 -> 1604 ms and perf-splash 2264 -> 1796 ms. A
commit that changed no code moved the perf median by 502 ms: it touched one markdown file, so there
is no reading of that number other than the instrument. Across the four runs of these four apps so
far, the medians span 902-1234 ms on project, 977-1762 on splash, 1604-2345 on perf and 1796-2581 on
perf-splash.

The noise floor is a bar, then, and it is the one that governs every startup claim: with 502 ms of
movement on a 2106 ms measurement, nothing under about half a second on this instrument is a result.
A startup improvement has to beat the noise floor or be measured a different way - otherwise the
next person to land one quotes a 200 ms win that is inside the spread, and the page that was written
to prevent that becomes the page that certifies it.

### What that does to the claims already on this page

Read against the bar above, claim by claim:

| claim on this page | against the spread |
| --- | --- |
| the first-frame bar, under 1000 ms on the app's own share | a target, not a measurement - and nothing on this page claims to meet it. It cannot be judged by one emulator run either: the spread on the nearest app (perf) is 561 ms, more than half the bar. |
| the 747 / 899 / 981 ms figure | removed before this spread was measured, for the same reason it now measures: two runs of the same image and the same APK differed by 2x. Inside the spread, so it was never evidence. |
| "two runs of the same image and the same APK differed by 2x" (1898-3374 against 1048-1270) | supported, and now quantified: the same code moved 30% on perf with no settle difference. This one is a statement about the instrument, not a cold-start claim. |
| the scroll and filter bars (16.67 / 8.33 ms, p95 over a 10 s scroll, the mean of ten rebuilds) | not cold start, and no run-to-run spread has been measured for them - so they are unmeasured rather than supported, and nobody knows what a null result looks like on the two numbers a change to the draw path will actually be judged on. A two-run unchanged-code spread for those bars is worth more than any single improvement, for the same reason the cold-start spread above was - and the A/B-inside-one-run rule applies before anyone quotes a frame-time change. |
| every number in the spread table above | a measurement of the instrument's noise, not a claim about a change. |

Nothing else on this page is a cold-start claim. Anything that used to be here, and was smaller than
its app's spread, is not evidence even when it was true when written - which is why the rule above
is written as a bar rather than as advice.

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

## The app's own clock

Since 0c068543 the runtime prints the app's own cold start: `startup app first frame ms=<n>` from the
first instruction of `main` to the first frame the surface actually presented, and `startup app no
frame ms=<n> (main returned without presenting)` when nothing ever presented. `tools/emu-startup-parse.py`
carries it as `app_clock` per run and as `app_median_ms` / `app_min_ms` / `app_max_ms` in the summary.
It exists because the platform's clock cannot tell a slow app from one that never drew: in run
48836405899 the build that presented no frame launched faster by `am start -W` (985 / 945 / 869 ms
against 1502 / 1009 / 968 ms for the same app with the hold).

It answers a different question from the harness total, and both are needed:

| question | number |
| --- | --- |
| did the app draw, and how long after our code started | `app_median_ms` |
| how long from the tap to the screen, process start and ART included | `total_median_ms` |

Two runs of the same head (0c068543), five cold runs per app, emulator:

| app | run 1 total (range) | run 1 app (range) | run 2 total (range) | run 2 app (range) |
| --- | --- | --- | --- | --- |
| project | 1027 (860-1062) | 482 (358-865) | 939 (908-986) | 596 (338-735) |
| splash | 1244 (927-1254) | 857 (420-906) | 1103 (979-1196) | 680 (439-730) |
| perf | 1471 (1433-1677) | 1251 (1142-1427) | 1782 (1691-1837) | 1405 (1289-1466) |
| perf-splash | 1892 (1654-1965) | 1277 (1165-1433) | 1931 (1839-2098) | 1422 (1360-1539) |

The app's clock does not reduce the noise floor on this emulator: between the two runs the medians
moved by 88 / 141 / 311 / 39 ms on the total and by 114 / 177 / 154 / 145 ms on the app clock - a mean
absolute movement of 145 against 147 ms, which is no improvement at all. Within one run it is the
same story: project's app clock spans 507 ms while its total spans 202. The floor is inside our own
path - EGL bring-up and the first swap under SwiftShader, where the swap stage alone runs 284-1258 ms
across these eight app-runs - and a clock that avoided it would have to stop timing the part that
costs the time.

What the clock does buy is honesty, not quiet: it measures the span it claims (the app median agrees
with the same run's `run + gfx + swap + visible` stages within 14%, mostly within 5%), it moves
between runs (482 -> 596, 857 -> 680, 1251 -> 1405, 1277 -> 1422) so it is neither truncated nor
frozen, and an app that never presents reports `no frame` instead of a fast number.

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
