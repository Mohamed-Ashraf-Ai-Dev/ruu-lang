# Cold start to first frame: how the number is measured

The language had no number for how long it takes to get a picture on a screen. This page is the
method behind the one it has now: what is measured, on what, what the number includes, and how it is
repeated. The number itself lives in the run (`android-startup` workflow, `startup.txt` artifact and
the run's summary), never here, because a number copied into a document stops being a measurement
and becomes a claim.

## What the number is

From the instant the kernel created the process to the instant the first frame was presented, read
by the program itself on the device.

That start point is deliberate. A clock read at the top of `main()` measures the program's own work
and calls the platform's share nothing, and the platform's share is most of a cold start: the zygote
fork, ART start-up, `System.loadLibrary("program")` loading and relocating a 600 KB shared object,
the JNI call, the wrapper building its view and waiting for a surface. So the start comes from
`/proc/self/stat`, which the kernel wrote when the process was created, before any of our code ran.

### What the number is made of

`cold_start_ms` is not one thing, and most of it is not Ruu. Split it with the fields the line
already carries:

| part | what it is | range across the three recorded runs (per run, 15 launches) |
| --- | --- | --- |
| `lang_ms` = `pre_main_ms` + `draw_ms` | the language's own share: ART and `System.loadLibrary` before `main()`, plus the program's frame work | 367 to 937 ms |
| `cold_start_ms - lang_ms` = `wait_ms` + `blit_ms` + `swap_ms` | the emulator's graphics bring-up: EGL, the first upload, the first present | 736 to 1653 ms |

So the number this workflow gates is mostly SwiftShader, the emulator's software rasteriser, doing
the first present. The largest single spread in the recorded set is inside that phase - 917 ms
between five launches of one run - which is why the bars are set from the maximum per-run value and
why a tighter instrument would buy nothing: the variance is in a phase that is not ours and cannot be
made quiet from inside the language.

**A device number will differ, and it will be smaller.** A phone presents through a real GPU, which
does not pay SwiftShader's cost. This measurement bounds the emulator: it says what a regression in
our own work looks like on a machine whose graphics path is software, and it does not predict a
phone's first frame. A phone number needs a phone, and the same instrument.

The 340 ms swing between two medians of one tree is unresolved. The largest spread in the recorded
set is in the graphics phase, which is not ours, but that does not attribute the swing in the
language share: it is unattributed, and "The 340 ms swing on `a818e40b`" below says exactly why the
runs cannot settle it and what would.

## The two ends, exactly

    start_ms  field 22 of /proc/self/stat: the process start time in clock ticks since boot,
              multiplied by 10 ms. USER_HZ is 100 in the Linux userspace ABI on every Android
              ABI this builds for (sysconf(_SC_CLK_TCK) answers 100).
    now_ms    os::monotonic_ms(): CLOCK_MONOTONIC, whose fixed point on the native backends is
              boot (std/os.js says so), read immediately after ruu_gfx_swap() returned 1 - after
              the buffer holding the first frame was queued for the display.
    cold_start_ms = now_ms - start_ms

**Why not /proc/uptime, which is the obvious partner for field 22.** Because an app cannot read it
on the device. The instrument's first emulator run read field 22 without trouble (`start_ticks=3150`)
and got `-1` from `/proc/uptime` on both of its reads, in the same process, through the same `fs::`
call: the per-process file is allowed to an app and the system-wide one is not. `os::monotonic_ms`
is a syscall, needs no file, and has no such permission. It is also the *better* clock: field 22 is
measured in the CLOCK_MONOTONIC base, and `/proc/uptime` is CLOCK_BOOTTIME, which would have drifted
from it across a suspend.

Field 22 is read the way `tools/device-epoch-selftest.sh` reads it for launch epochs, and for the
same reason: field 2 is the command name in parentheses and may itself contain spaces and
parentheses, so the count starts after the last `)` and field 22 is the 20th field from there. A
whitespace split reads the wrong field on a line like `1307 (foo) bar) S ...`.

**Resolution: 10 ms.** Both ends are kernel centisecond fields. The subtraction cannot be finer than
its inputs, and the run says so rather than implying a stopwatch. This matters for judging a
regression: a bar has to be well above 10 ms to mean anything, which is why the bar is a fraction of
the number and not a handful of milliseconds.

**The one assumption, and its two witnesses.** That starttime is in USER_HZ ticks. If that were
wrong, this number would be off by a factor, not by a few percent.

The first witness is the program's own: it reads the monotonic clock at entry as well, so
`pre_main_ms = enter_ms - start_ms` is the time this process spent before `main()` - which cannot be
negative. A wrong ticks-per-second scale makes it negative, and the driver fails on that before it
looks at the number.

The second is the platform's own `am start -W` TotalTime, recorded beside it for the same launch.

The first version of this check assumed TotalTime begins before the process exists, and failed when
the app's number was larger. Run 49252239872 disproved that with arithmetic: the app measured 1961 ms
from fork to frame, the platform 1703 ms, so the platform's window began 258 ms *into* the process's
life - which is where the activity is launched, after ART init and before `main()` (that run's
`pre_main_ms` was 516). A window inside the process's life is not an error, so the check no longer
subtracts and judges a sign.

What it did next was print both numbers and `pre_activity_ms = cold_start_ms - am_total_ms`, the
offset of the platform's window from the fork, and fail when it fell outside
`-600 .. pre_main_ms + 600`. **That bound is gone, and the reason is measured rather than argued.**

The difference is only a window offset if both intervals END at the same instant, and they do not:
`cold_start_ms` ends after `ruu_gfx_swap()` returned, `TotalTime` ends when the platform considers the
activity drawn. A probe (branch `probe/startup-total-vs-cold`, run `50302131655`) inserted a known
400 ms AFTER the frame was handed over and BEFORE the app read its clock, which grows `cold_start_ms`
by exactly 400 ms and cannot grow `TotalTime`. The median `pre_activity_ms` moved **+423 ms**, and
`TotalTime` moved 206 ms inside a spread that already spans 1023-1608 on unprobed runs: the
difference carries post-frame work one for one.

Worse, the quantity's own noise is larger than the bound it was judged against. On one commit and one
image, five healthy unprobed runs (run `50290104948`) read **307, 623, 671, -169, 529** - an 840 ms
spread against `CROSS_MS = 600`, with a sign that is not stable either (`-169` means the platform's
window appeared to begin before the fork on a healthy run). A bound inside its own noise does not
detect a wrong clock; it reports which side of the noise the run landed on. That is what the red at
`3be4f185` was: a small-ish `pre_main_ms` meeting a large-ish `pre_activity_ms` from that spread. <!-- not-on-main: 3be4f185 a branch merge; the same tree is on main at 8ef5b144 -->

So the two numbers are still printed per run, and the difference is printed once per job with its
distribution (`startup two_clocks values_ms=... min_ms=... median_ms=... max_ms=... spread_ms=...
reported_not_judged=1`). Nothing is asserted on it. What the instrument still proves, it still
asserts: the marks are ordered and inside the process's life, `cold_start_ms` is above the floor,
`pre_main_ms >= 0`, and every field is present and a number.

**WHAT IS JUDGED AND WHAT IS NOT, in one place.** `tools/startup_reconcile.js` judges the program's
own numbers against each other, with no platform clock involved: `app_ms` must equal
`wait + draw + blit + swap` exactly, and `cold_start_ms` must equal `pre_main_ms + app_ms` within the
10 ms tick quantisation (12 ms). Those tolerances come from a mechanism, not from a spread, and a
clock scaled wrong by 1.4 fails the second identity by 784 ms - which is what the removed bound was
for, caught now by arithmetic instead of by a tolerance. The platform's `TotalTime` against the
program's is **reported and not judged**: `platform-outlasts-process` and `end-instants-differ` both
keep the run, name the numbers, and assert nothing, because the quantity is the same difference of
two clocks that do not share an end instant whose spread (840 ms) is wider than the 600 ms tolerance.
A launch of zero or less is still a failure: that is not a measurement, it is an absent one.

## What is in the frame, and what is not

`examples/android-startup` draws a clear and four filled bars straight into the runtime's
framebuffer, then blits and swaps. Nothing in the measured path loads a font, shapes text, lays
anything out or touches a file other than the two `/proc` reads.

That is the point: this is the **language's floor**, not an app's first frame. A real app's first
frame adds font loading and shaping and layout on top, and those have their own instruments. A
number from here answers "how long until Ruu can put any pixel on a screen", which is the axis that
has to exist before an app's number means anything.

## What proves the instrument

An instrument that can print a plausible number while measuring nothing is the failure this whole
page is built against, so the run refuses to report one unless every one of these holds:

| check | what it rules out |
| --- | --- |
| `swap=1`, `blit=1`, `ready=1`, `surface=WxH`, `fb=1` | the frame was never presented, or there was no surface, or the software framebuffer was never allocated and the frame was drawn into nothing. The second emulator run of this instrument printed `blit=0, swap=1` for exactly that reason: a swap that presents an empty buffer is a green that measured nothing |
| `startup selftest pass=10 fail=0` on every launch | the parser reading the wrong field. The known answers include a command name with a space and a closing parenthesis, a truncated line, an empty line, and an uptime fraction that is not two digits |
| no pid after `am force-stop`, retried up to three times with a bounded wait after each | a warm start reported as a cold one. The retry is there because a stop that leaves the process alive is an adb or emulator condition, not a warm launch: `force_stop_tries` on each run's line says how many stops that run needed, and a process that survives every attempt still fails |
| `cold_start_ms` at or above the floor (100 ms) | a process that was not cold, or a start that was not read |
| `pre_main_ms >= 0` | the ticks-per-second scale: the clock at entry cannot be earlier than the process start |
| nothing, on `pre_activity_ms` | it is printed with its distribution and asserted on by nothing: its run-to-run spread (840 ms over five healthy runs) is larger than the 600 ms bound it used to be judged against, so a bound there reports noise rather than a wrong clock |
| the line's `pid=` equals the process `pidof` reports | a line read from an earlier launch. Run 2 of this instrument printed run 1's line digit for digit after a `logcat -c` that did not empty the buffer, and a median of five such runs is one run counted five times |
| a distinct `start_ticks` in every run | the same launch counted twice, checked beside the order guard so a repeat is refused for what it is |
| the logcat buffer proved empty before each launch | the clear above: the driver reads the buffer back and does not launch until it holds nothing |
| a `startup steady` line on every launch | a run that measured the cold start and then silently skipped the rate. A missing rate is refused, not reported as "no rate this time" |
| the printed `cold_start_ms` equals `now_ms - start_ms` | a number that is not the difference of the instants it prints (pinned in `tests/android_startup.test.js`) |

The parser's known answers run on every launch, after the measurement has already been printed, so
the test cannot move the number it is testing.

## The bars

Two bars, because the total here is two things.

On the run that first produced a number (49252239872, PR #248, head 95cfb22f, API 30, x86_64,
`google_apis`), `cold_start_ms=1961` split like this:

| field | ms | what it is |
| --- | --- | --- |
| `pre_main_ms` | 516 | fork to `main()`: ART, `System.loadLibrary("program")`, JNI, the wrapper's surface |
| `wait_ms` | 599 | `main()` to the first instant the program can draw: the surface wait plus the first `ruu_gfx_ready()`, which brings EGL up |
| `draw_ms` | 1 | the program's own frame: canvas allocation, clear, four bars |
| `blit_ms` | 368 | the first upload of the canvas |
| `swap_ms` | 477 | the first present |

So 1444 ms of that total was SwiftShader getting ready to display a frame whose own drawing was at
the clock's floor - `draw_ms=1`, which means "under a millisecond", not "one millisecond". A tight bar on the total would go red on the rasteriser's variance; a loose bar on the
total cannot see the language regress by a second inside a ceiling of two. Hence:

| bar | value | derived from | what it catches |
| --- | --- | --- | --- |
| total ceiling, `STARTUP_BAR_MS` | 2525 ms | 2020 x 1.25, where 2020 is the largest per-run `cold_start_ms` across the three runs in "How a bar is derived" below | a catastrophe: the whole cold start doubling |
| language bar, `STARTUP_LANG_BAR_MS` | 1175 ms | 937 x 1.25 rounded up to the next 5 ms, where 937 is the largest per-run `lang_ms` across the same three runs | a regression in our own work: the library, the engine, the program's first frame |

`lang_ms = pre_main_ms + draw_ms` is the language's own share, and the line carries it as its own
field so neither the driver nor a reader has to subtract it out of a sentence. The driver checks that
the line's arithmetic holds (`lang_ms == pre_main_ms + draw_ms`) before it judges anything.

### The first run whose five launches were five launches

Run 49264274147 (base `a818e40b`, API 30, x86_64, `google_apis`, five runs) is the first whose five
launches were proved distinct before its median was computed: `start_ticks` 7043, 7846, 8476, 9026,
9528, each with its own pid, which the driver prints beside it (`startup run=... pid=... live_pid=...`)
and summarises on one line (`startup launches start_ticks=... pids=... distinct_start_ticks=5
distinct_pids=5`). The proof is in the log, not only in the code that enforces it.

| number | value | against its bar |
| --- | --- | --- |
| `cold_start_ms` median | 1496 ms | inside the 2525 ms ceiling |
| `lang_ms` median | 565 ms | inside the 1175 ms bar |
| steady-state rate median | 979 us per frame | no bar yet: the rule is the third recorded median |

The run before it reported 757 ms for `lang_ms` and failed the bar, and that sample is the one the
stale-line defect inflated. Neither bar was re-derived from it, which is why the language bar is
still the provisional 650 ms rather than a number fitted to a measurement that could not be trusted.

**The same head then failed the same bar.** Run 49265304053 (the same base `a818e40b`) reported a
`lang_ms` median of 679 ms against the 650 ms bar, with a per-run value at 843 ms, and five distinct
launches again. Two runs of one tree, medians 565 and 679 ms, one green and
one red: the instrument is sound and the bar is the thing that is wrong. That is why the derivation
rule above changed to the maximum per-run value.

### The 340 ms swing on `a818e40b` is unattributed, and the runs cannot settle it

Two runs, one tree: 49264274147 and 49265304053, both base `a818e40b`, five launches each with
distinct `start_ticks` and `pid`. Their `lang_ms` medians are 565 ms and 679 ms, and the second
carried a single launch at 843 ms. The bar these were judged against was 650 ms, so one run passed and
the next failed on the same code. That is what made the bar wrong, and the bar is now derived above
the largest observation (1175 ms), so a swing this size no longer decides a verdict.

It is still unattributed. Three causes are possible - the machine under load, a first-launch effect,
or something in the measure path - and the data these two runs collected cannot separate them. The
reasons are about what was recorded, not about how hard the question is:

- **The part that moved was recorded as one number.** `lang_ms` is `pre_main_ms` + `draw_ms`, and on
  the run where both are printed, 516 of 517 ms of `lang_ms` was `pre_main_ms`. On these runs
  `pre_main_ms` is a single figure: the wrapper marks that split it into `platform_ms` (zygote, ART),
  `library_load_ms` (`dlopen`, relocations, `JNI_OnLoad`), `surface_ms` and `handoff_ms` arrived after
  them, which is why the run table below has no split column for any of the five. The one comparison that
  would say "ART under load" against "our own load path" does not exist for the tree these numbers
  belong to.
- **Nothing about the machine was recorded.** A launch line carries the clocks, the phase fields,
  `start_ticks`, `pid` and the resolution. It carries no host or guest load, no emulator boot age, no
  page-cache or dexopt state of the installed APK, and no count of what else was running on the
  runner. "Emulator load" is not a variable in these runs: it is a hypothesis with no column, and no
  number of repetitions of an instrument turns a hypothesis into a measurement of something the
  instrument does not record.
- **A first-launch effect is the one that can be read, and it does not fit.** The five per-launch
  values are printed in order, so a warm-up shows as the first launch being the outlier. In the
  language share it is the smallest of the five in the first run (367, against 680 760 417 565) and
  the second largest in the second (777, against 843 641 679 559). That does not rule a cache effect out,
  because it would vary, but it is not the shape a first-launch effect makes.
- **The swing is the width of the distribution, not an event.** Inside one run the five `lang_ms`
  values span 393 ms (first run) and 284 ms (second). The 340 ms between the two medians is the size
  of the spread those medians are drawn from, so they are two samples of a wide distribution rather
  than two regimes. What needs a cause is the width, and the width is in `pre_main_ms`.

**What would attribute it, so this is not a dead end.** Two changes, either of which makes the
question answerable and neither of which needs a new instrument:

1. Read the split the driver now records. `platform_ms` against `library_load_ms` on two runs of one
   tree is exactly the comparison above, and the marks exist today; a run that carries them separates
   "ART under load" from "our own load path" without a new measurement technique.
2. Record the machine beside the number. One line per launch carrying the host's load average (or the
   guest's `/proc/loadavg`) sampled at launch time gives the load hypothesis a column, and then the
   correlation is something a reader can check instead of a story about a runner.

Neither can be applied to `a818e40b`. The two runs predate the marks, and the commit is no longer an
object in this repository - `git fetch origin a818e40b` answers `couldn't find remote ref` and
`git cat-file -t` says it is not a valid object name - so a re-run measures a different tree and its
numbers belong to a different row. That is why this is written as unattributed and not as
"environmental noise": noise is the name of the gap, and naming a gap is not the same as explaining
it.

**This is not the two-clocks defect.** The row `todo-01MA32GVCDN19NSJSY29C8N4WR` records that
`pre_activity_ms` - the app's cold start minus the platform's `am start -W` TotalTime - was judged
against a 600 ms band while its own five-launch spread measured 840 ms, and that the quantity carries
whatever the process does after its frame is handed over. That is a real instrument defect and it is
being fixed separately, but it is a different quantity: `lang_ms` is `pre_main_ms` + `draw_ms`, and
neither term is `pre_activity_ms`, so that defect does not move these medians and fixing it will not
explain this swing.

### What `lang_ms` is not

`lang_ms` was 517 on that run, and 516 of it was `pre_main_ms`. So the language bar measures **how
long until the runtime is ready to draw** - ART, `System.loadLibrary("program")`, the JNI call, the
wrapper's surface - and not what a frame costs. The program's own frame was `draw_ms=1`, which is the
clock's floor: `os::monotonic_ms()` returns whole milliseconds, so "1" means "under one millisecond".
A regression in drawing would not show at this resolution, and nobody should read 650 ms as the price
of a frame.

That is a real limit and it is stated rather than papered over. Getting below it needs one of two
things: a clock finer than a millisecond (a language change - the runtime already reads
CLOCK_MONOTONIC, but the API truncates to whole ms), or a repetition loop that times N frames and
divides, which turns the 1 ms floor into a mean with microsecond resolution. Either one would give
`draw_ms` its own number and its own bound. Neither is in this change, so the language bar above is a
runtime-initialisation bar, and it is named as one.

### What is inside `pre_main_ms`

`pre_main_ms` was one opaque number, and on the runs that first produced a real figure it was also
the part that moved most (733 to 1113 ms across five runs of the same build). The wrapper now marks
four instants inside it with `android.os.SystemClock.uptimeMillis()`, which is CLOCK_MONOTONIC in
whole milliseconds - the same clock `os::monotonic_ms()` reads - so the marks subtract from the
program's own `start_ms`, `enter_ms` and `now_ms` with no conversion. The driver prints them beside
the rest, each as the median of the runs:

| part | from | whose work it is |
| --- | --- | --- |
| `platform_ms` | `start_ms` to the wrapper's `onCreate` | zygote, ART, the activity being built. Not ours |
| `wrapper_create_ms` | `onCreate` to the load call | the wrapper's own view tree. Ours, but the wrapper's |
| `library_load_ms` | the load call to the load returning | `dlopen`, relocations of `libprogram.so`, `JNI_OnLoad`. Ours |
| `surface_ms` | the load returning to the first surface | the system's surface. Not ours |
| `handoff_ms` | the surface to `main()` | starting the render thread. Ours, and tiny |
| `program_ms` | `main()` to the first frame | the fixture's own `app_ms` |

`ours_from_load_ms` is the load to the first frame, and it is the slice a language bar can honestly
judge: everything before it is ART and the system's surface, neither of which the language can move.
The language bar above stays where it is until three medians of this split exist with their run ids;
then it is re-derived on `ours_from_load_ms`, and `pre_main_ms` keeps a loose ceiling of its own.

A marks line that is missing, or whose instants are not in the order a launch must produce them,
fails the run: a split computed from another launch's marks would be a plausible number about
nothing. `tests/emu_startup_driver.test.js` pins both, and pins the arithmetic of the parts.

**Both bars have been made to go red for their own reason**, because a bar that has never failed is
the same defect as a fixture that cannot fail. `tests/emu_startup_driver.test.js` drives the driver
with two runs built for exactly this:

- the language's own work regresses to 1202 ms while the total stays at 2200 ms: the language bar
  goes red and the total ceiling stays green, which is the case a single ceiling would miss;
- the total goes to 2600 ms while the language share stays at 502 ms: the ceiling goes red and the
  language bar stays green, so the two are not the same check wearing two names.

**They were provisional in one specific way, and that is now fixed.** Each started as one
measurement x 1.25, and the language bar was shown to sit inside the noise of its own instrument (see
below). Both are now derived by the rule that follows, from three recorded runs.

**How a bar is derived, and it is not from a median.** Three recorded runs, the **maximum per-run
value** across them, plus a stated margin, with the run ids written beside the bar. A median hides
the spread that matters: on this image the same head produced language medians of 565 ms (inside the
bar) and 679 ms (outside it), with one run at 843 ms. A bar set from medians would pass or fail on
which three runs happened to be picked, and the gate would flap on unchanged code - which is exactly
what the 650 ms bar does now.

The three runs the current bars are derived from, all with the fixed instrument (five launches each,
proved distinct by `start_ticks` and `pid`, both printed):

| run | base | `cold_start_ms` per run | max | `lang_ms` per run | max |
| --- | --- | --- | --- | --- | --- |
| 49264274147 | `a818e40b` | 2020 1520 1496 1379 1414 | 2020 | 367 680 760 417 565 | 760 |
| 49265304053 | `a818e40b` | 1793 1892 1576 1498 1352 | 1892 | 777 843 641 679 559 | 843 |
| 49266221869 | `b137dc4a` | 1580 1893 1650 1882 1593 | 1893 | 767 937 631 725 634 | 937 |
| 49267894445 | `0037d0d8` | 2183 1864 1107 1223 1081 | 2183 | 987 871 451 766 507 | 987 |
| 49268907149 | `6acd83b7` | 2815 1830 1696 1490 1869 | 2815 | 1628 786 898 645 1040 | 1628 |

The first three rows are the ones the bars were derived from. The last two were recorded after the
derivation and are shown beside it rather than folded into it: a run inside the bar is not a reason to
re-derive, and neither is a run whose maximum is outside it. Both of the later runs passed, because
**the gate judges the median**, and that is what a median is for - the claim it makes is "the typical
startup is under the bar", not "no launch is ever over it". Run 49268907149 carried a single launch at
1628 ms of `lang_ms` and 2815 ms of `cold_start_ms`, both over their bars, and a median of 898 and 1830
inside them. Judge the maximum and the gate would flap on exactly the 2.2x spread this tree shows.

The arithmetic, so nobody has to re-derive it: `STARTUP_BAR_MS = 2020 x 1.25 = 2525`, and
`STARTUP_LANG_BAR_MS = 937 x 1.25 = 1171.25`, rounded up to the next 5 ms = 1175. The margin is 1.25,
the same margin the first bars used, stated here rather than implied. The 340 ms swing that made the
old bar wrong is still open as an investigation; this bounds it, it does not explain it.

**Where the swing actually is, from the numbers already recorded.** `cold_start_ms - lang_ms` is
exactly `wait_ms + blit_ms + swap_ms`, the emulator's graphics bring-up, because `lang_ms` is
`pre_main_ms + draw_ms`. Subtract it per run and the picture is not one phase moving:

| run | `lang_ms` per run | spread | `cold - lang` per run (wait+blit+swap) | spread |
| --- | --- | --- | --- | --- |
| 49264274147 | 367 680 760 417 565 | 393 | 1653 840 736 962 849 | 917 |
| 49265304053 | 777 843 641 679 559 | 284 | 1016 1049 935 819 793 | 256 |
| 49266221869 | 767 937 631 725 634 | 306 | 813 956 1019 1157 959 | 344 |

The largest single swing in the whole set is the emulator's graphics bring-up inside run
49264274147 - 917 ms between its own five runs - and that is SwiftShader, not the language. That puts
most of the total's variance in a phase that is not ours; it does not attribute the 340 ms between the
two language medians, which is the question in "The 340 ms swing on `a818e40b`" above, and the
hypothesis worth one cheap test there is runner CPU contention read through the split's `platform_ms`
and `library_load_ms`. This is recorded as evidence, not as a conclusion, and it does not change
either bar: the bars are set from the maximum per-run value, which is what a noisy machine requires.
**The derived value is a baseline, not a formula that recomputes.** A later run over 2525 ms or
1175 ms is a red that has to be explained - what changed, in which commit, on which backend - and it
is never a signal to re-derive the bar. Re-deriving is a deliberate act with a stated reason and a
fresh three-run baseline recorded in this section with its run ids: the environment changed, the
runner image changed, the emulator image changed. "It went red, so the number moved" is how a
performance gate stops being one.

**What the width costs, stated rather than discovered later.** 937 ms against 565 ms on the same tree
is a 66 per cent swing, so a 1175 ms bar will not notice a real regression smaller than that. That is
the price of bounding the environment's noise with a single threshold. The way to get the sensitivity
back is to shrink the swing - which is why the open investigation above is the thing that would make
this gate good rather than merely green - and not to narrow the bar below the spread it has to
survive.

**A fourth run, recorded and not used to move anything.** Run 49267894445 (head `0037d0d8`, the first
run under the derived bars) reported `lang_ms` 987 871 451 766 507 - a largest per-run value of 987
against the 937 the bars were derived from, with a median of 766 inside 1175 and a total median of
1223 inside 2525. So the swing is wider than three runs showed (451 to 987 on one tree) and the 1175
bar now carries 19 per cent of headroom over the worst observation rather than the 25 per cent the
derivation assumed. Neither bar moves: a run inside the bar is not a reason to re-derive, and the
number that needs fixing is the swing.

So every run prints the spread and not only the middle: `startup runs=... values_ms=... min_ms=...
median_ms=... max_ms=...` for the total and `startup lang_values_ms=... lang_min_ms=...
lang_median_ms=... lang_max_ms=...` for the language share. The spread is what made this bar wrong,
and it has to be visible in the log or the next person sets another bar against one number.

No bar has been re-derived under this rule yet. The steady-state rate waits for the same three runs,
and it gets a bar by the same rule or it gets none.

### It is not a required check, so a red does not block a merge

Everything above is about the job's behaviour, and the job does what it says: it runs on every pull
request and every push to `main`, and it fails when either bar is exceeded. What it is **not** is a
required status check on `main`. Making one required needs repository admin rights, which the
automation that maintains this lane does not hold, so a red does not stop a merge until somebody with
those rights marks `startup (emulator)` as required.

Until then the honest statement of what protects this number is: a person reads the check on every
pull request. That is one setting short of "the number cannot regress unnoticed", and it is written
here rather than left to be discovered by whoever merges a regression.

## The steady-state rate, and the question it answers

Two lines now, and they answer different questions. Neither can stand in for the other:

- `startup cold_start_ms=1961 ...` answers **what a launch costs**: one frame, the first one, from
  the instant the kernel created the process to the instant that frame was presented.
- `startup steady frames=1000 total_ms=438 us_per_frame=438 ...` answers **what a running program
  pays to produce a frame**: the same frame drawn a thousand times and divided by the count. It is a
  rate, and it says nothing about starting up.

The rate exists because the cold start cannot resolve a frame. `os::monotonic_ms()` is whole
milliseconds, so `draw_ms=1` in the line above means "under one millisecond" - the clock's floor, not
a measurement of drawing. Timing 1000 frames and dividing turns that floor into a mean good to a
microsecond. The fixture doubles the batch from 1000 up to 64000 until the batch lasts at least
100 ms, so a faster machine still gets a resolved mean instead of a single tick, and a slow one does
not spin here. It runs after the cold-start line has already been printed, which is why it cannot
move the number above it.

**What the rate includes, and what it leaves out.** It draws into the framebuffer - the clear and the
four bars - and does not upload or present. On this emulator the first upload was 368 ms and the
first present 477 ms, both SwiftShader; a thousand of those would be a fifteen-minute run that
measured the rasteriser. So this number is the language's own per-frame work, and a frame-to-screen
cost on this image is this number plus whatever the present path costs, which is not measured here.
On a host at 1080x2400 the loop reports 438 us per frame; that validates the loop, it is not a device
number, and the device number is recorded when the loop first runs there.

**Its bar is not recorded yet, on purpose.** It follows the same rule as the other two: the highest
of three medians, with the run ids written beside the number. Until the third median exists the
driver prints `startup steady verdict=UNGATED` and fails nothing, because a bar typed from one run
would be a guess wearing a bar's clothes. The gate is already wired (`STARTUP_STEADY_US`), and
`tests/emu_startup_driver.test.js` proves it can go red for its own reason: a run where the rate
regresses to 400 us against a 300 us bar fails while the cold start and the language share both stay
green, and a run where one fast batch sits among four slow ones still fails, because the bar is
judged on the median.

A mean hides what a single frame did: 1000 frames averaged cannot show one slow frame, and the
difference between the first frame and the thousandth is not measured. The batch is drawn after the
surface is up, so it does not include the cost of bringing the surface up either.

## What runs it

`.github/workflows/android-startup.yml` runs on every pull request, every push to `main`, and on
dispatch. It builds the APK, asserts both native libraries are real ELF libraries for their ABI,
boots an x86_64 API 30 `google_apis` emulator with the same software-rasterised surface the
correctness run uses, and hands the APK to `tools/emu-startup.sh`.

The driver installs it, runs it cold five times (`RUNS`), and records beside the number: the API
level, the release, the abilist, the installed package's `primaryCpuAbi` (the ABI the system
actually loaded the library from, not the one the APK carries), the system image's fingerprint, and
the APK's own ABIs. It judges the **median**, not the best run: a fast run cannot pull a slow
instrument under the bar.

`tools/emu-startup.sh` is itself tested without a device: `tests/emu_startup_driver.test.js` drives
it with a stand-in `adb` and asserts that each way the measurement can be wrong - a frame never
presented, a parser that fails its known answers, an app clock that disagrees with the platform, a
launch that was not cold, a number under the floor, a number past the bar, a rate that was never
measured, a rate past its bar - ends the run with a message naming it.

## Repeat it

Dispatch the workflow:

    gh workflow run android-startup --ref main

Or on a booted emulator, with the APK already built:

    node bin/ruu.js build android examples/android-startup/main.ruu \
      --package=dev.ruu.startup --name="Ruu Startup" --version-code=1 --type=debug-apk --out=out
    SHOTS=shots bash tools/emu-startup.sh out/dev.ruu.startup-debug.apk

On a host, which validates the instrument and is not evidence of a cold start:

    RUU_ZIG=<zig> node bin/ruu.js build examples/android-startup/main.ruu --backend=llvm \
      --android-gfx --fs-open --cap=env,args --link=fb/shim_env.c --out=/tmp/startupbuild
    SHIM_W=1080 SHIM_H=2400 STARTUP_ONCE=1 /tmp/startupbuild/program

Those three flags are the Android build's own policy, not a convenience: `androidEmitPolicy` in
`compiler/backend/apk/build_android.js` is what every APK is built with, and a host run under any
other policy is not the same program. `--fs-open` is what lets the program read `/proc` at all (the
host default confines `fs::` to a root directory) and `--cap=env` is what `STARTUP_ONCE` needs.
`STARTUP_ONCE=1` makes the program exit after printing instead of holding its frame on screen.

## Limits, stated plainly

- **The emulator is not a phone, and most of the number is the emulator.** SwiftShader
  software-rasterises the surface, and the graphics bring-up (`wait_ms + blit_ms + swap_ms`) ran 736
  to 1653 ms per run across the recorded runs while the language share ran 367 to 937 ms. The number
  is comparable with another run of this workflow on the same image, and with nothing else. A phone
  presents through a real GPU and will be faster; this bounds the emulator, it does not predict a
  phone.
- **It is a floor, not an app.** No font, no shaping, no layout in the frame. See above.
- **10 ms resolution**, from the kernel's own centisecond fields.
- **The steady rate is drawing only.** It excludes the upload and the present, which are the
  emulator's SwiftShader on this image and would swamp anything the language does.
- **Five runs, median.** The spread is reported with it (min and max in `startup.txt`), because an
  emulator's cold start varies run to run and one run is not a number.
- **Not a required check yet.** The job fails on a regression and does not block a merge, because a
  required status check needs repository admin rights this lane does not have. See "It is not a
  required check" above.
- **One process per run, and the stop is retried.** A force-stop that leaves the process alive is
  an adb or emulator condition, so the driver stops it again: up to three attempts, each followed by
  a bounded wait for the pid, and `force_stop_tries` on the run's line says how many that run took.
  A process that survives every attempt still fails rather than being reported as cold, and the
  failure names the count. Run 50684510056 lost a job to a single stale pid after run 0 had already
  measured cleanly, which is a gate people learn to re-run rather than read.
