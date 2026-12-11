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

## Emulator, APK a80dddef..., run 48706397025, half grid, the app's own entry stamp

Note on this heading, and on a wrong correction to it. The figures below are the app's own measurement: from tree
5311cb66, which built APK a80dddefdaa6c866b087bab143d4639a7cfd72d12526607a1fd5fd53cb13b88c, `main.ruu` line 525
prints `stamps::entry_report` on the first frame of every screen, and run 48706397025's log shows one process, pid
3537, printing a `stamps_entry` line as the drive tapped through screens 5, 0, 3, 0, 1, 2, 0.

An earlier version of this note said the opposite, that the line came from `examples/masrofy/stamps.ruu` as a
separate probe program, and that was wrong. It came from a search for the string "masrofy stamps" in `main.ruu`,
which found nothing because the string is built in the `stamps` module that `main.ruu` calls: a string search in
one file used as evidence about a whole program.

The one thing the APK in his hands cannot do: the commit that added the app's entry stamp is 5311cb66 itself,
"masrofy: stamp the first frame of a screen, region by region", and it is not an ancestor of the delivered tree
bea2789763ec920a219d2207e146ecdeb056ada6. APK 43c752de19fd97c0e71450999757f8513bd6e6d09a6f8f55e46b1fe5e470e8ad
therefore has no entry-frame instrument at all: a run that drove it directly, run 48736036370, captured 17,719 log
lines and none of them is a stamps_entry. So this number describes a build of the same app one instrument earlier,
at the same half grid, and it cannot be measured on the delivered binary without rebuilding it.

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

### Correction, 2026-12-11: the device slope has no control, not a zero control

The memory-slope step subtracts a no-draw baseline and reported it as 0 bytes a frame. That zero is not a
baseline. `nodraw.ruu` runs 600 iterations with no frame call in it at all, and on run 48735432439 its whole
capture carries one device clock: `mem start` at bt 466740, `mem canvas` and frames 100 to 600 and `mem done`
all at bt 466750. It finished inside a millisecond, so its "0" is the growth of a program that had already
finished before the sampler could take one reading inside its window.

So "the draw path adds 13,987 bytes a frame over the no-draw baseline" has no baseline behind it, and the
earlier reading of the same subtraction, that the Android draw path allocates about 12 KB a frame where the
host allocates 219 bytes, is a device figure with a broken control on the device side. The host side is
unaffected. The replacement is `examples/masrofy/nopaint.ruu`: the same 600 iterations, the same canvas, the
frame request and the present kept (`ruu_gfx_blit_rect` then `ruu_gfx_swap`, exactly as `main.ruu` presents),
and only `app::frame` removed, so the difference between it and `memprobe` is the drawing and nothing else.
Until a run of it exists, the device figure has no control rather than a zero control.

### The per-frame growth is the ART Java heap, and no trim collects it

The memory split, with a classifier that matches a mapping name on token boundaries rather than as a
substring, puts the growth in the ART Java heap at every canvas scale. Run 48727809542, APK
ed927b0a6f0eb94a759813d760db5eb35131bb899746bda76007be07bd2af33d: java 92.2 per cent of the growth at scale 1,
93.2 at scale 2, 95.6 at scale 3, the native allocator 4.1 to 6.8 per cent, and no graphics driver mapping
growing at all. Run 48735432439, APK 7c4ec6b8807b5b0ecb638c661dc6c26b249fc349b0d99aff2705b6efb731e501: 78.6,
92.5 and 94.5 per cent, the allocator 4.7 to 8.0, the driver zero again. The mapping sum and the process's own
resident agreed on the growth in every one of those runs.

An earlier reading of the same data said "driver 93.2 per cent", and that was wrong: the classifier matched
"ion" inside "regION space" and filed the Java heap as graphics-driver memory. The classifier now carries a
fixture of sixteen mapping names, including real driver mappings, and runs it before it prints a share.

Whether that heap is retention was then asked directly, with the trim probe: sample the region space at frame
200 and frame 600, send `am send-trim-memory MODERATE`, and `COMPLETE` if MODERATE collects nothing, then draw
200 more frames. On run 48735432439 neither level produced a collection in that process. Region space went
2,352 kB at frame 200 to 6,840 kB at frame 600, 11.2 kB a frame, and no trim moved it. So ART will not collect
under any pressure this app can apply, and "leak" here means the heap only grows until the system reclaims it.

### The site table was a burst of log writes, not a slow dump

The device site attribution printed 328 SITELIVE lines between 07:36:11.713 and 07:36:11.715 on run 48735432439,
stopped at site 534, and never printed its terminator; the program thread printed nothing again while the
process stayed alive, and the wrapper reported "no frame after 20 s". About 500 logcat writes inside two
milliseconds stop landing, so waiting longer cannot help. The fix is to write the table to a file the harness
reads as root and keep a short summary plus the terminator in the log.

## The rule this screen cost us

**A frame request must be justified by a change.** `need_draw` set on a pass where nothing changed is a
defect in every branch that sets it, not only in the one that showed it first. There are seven places in
`tick()` that set it (transition, toast, ring, bars, theme, digits, scroll) and each of them now records
which one it was in `need_why`, printed on every frame line. `tickprobe.ruu` is the standing check: a
settled app must ask for no frame over 240 ticks, every animation started from the middle must end when
the clock advances, and a tick with no time must end every animation and ask exactly once.

**A tick with no time ends an animation rather than repeating it.** If `dt <= 0` the branches in
`tick()` cannot advance anything, and asking for a frame there repeats the request for as long as the
clock stands still. So a zero delta snaps every animation to its target and asks for one frame to show
that, marked `why 8` on the frame line. The ask is conditional on something having been moving: the
first version of that block asked on every zero-delta tick forever, and `tickprobe`'s `zero_delta` case
went red on it, which is why that case exists.

### Correction, 2026-12-11: the still screen was not repainting

An earlier version of this note, and the commit messages around it, said the statistics screen paints
continuously with nothing happening, and read the 183 of 203 tick-driven frames as a branch stuck or
re-armed in `tick()`. That was wrong, and the field that was added to test it is what disproved it.

`ndsrc` says where in the frame loop the request came from, not what started it. Run 48717852645, APK
`b8254b61c9893bd0bf6f30686ed0a7022df351952ff1c9e4488da188187acb16`, screen 1: 207 frames in the whole
drive, 17 of them carrying `ev > 0` and 190 tick frames, `dtms` never zero (min 16, median 54, max 100),
and `whyval` reaching exactly 1000 on 17 frames. Every burst is one tap - the drive taps the statistics
tab once and the month chevron eight times - resetting `bars_t` to 0, eleven or twelve frames climbing to
1000, and then no frame at all until the next tap. The app does not repaint a still screen.

## What the frames are doing

- The statistics screen paints in bursts, not continuously: one tap starts the bars animation and it
  ends twelve frames later at `whyval 1000`, then the screen asks for nothing. Seventeen taps in the
  drive, seventeen bursts, 207 frames. The `ndsrc`, `ev`, `why`, `whyval` and `dtms` fields on the frame
  line are what settled this, and the correction above is what it settled.
- **The frame period is not the paint, and it is the next question.** Frames arrive every 52 to 66 ms
  while the bars animate (median 54), which is about 18 a second on this emulator, against 19 ms of
  paint and 17 ms of blit. The frame line now carries `loop_ms` (the period between two iteration
  starts), `wait_ms` (the sleep the loop chose, measured rather than assumed) and `unaccounted_ms`
  (the previous period minus input, paint, blit and that sleep), so the difference is named rather than
  guessed at. Emulator only: a phone may hold 60 fps and this instrument cannot say what his does.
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

## Rules this file learned the hard way

**A per-frame number is only comparable with another job's if the probe binary is the same.** The same
release APK, sha256 `7c4ec6b8807b5b0ecb638c661dc6c26b249fc349b0d99aff2705b6efb731e501`, has been measured at
11.2 kB a frame on the trim probe and 26.5 on a later build of the same probe design, and the scale cut that
read 6,359 / 7,802 / 13,987 on one job read 22,968 / 23,869 / 20,264 on another. The app did not change
between those runs; the probe APK did. So a growth figure carries the probe APK's sha256 beside the app's, and
a comparison across jobs is not made until the probe is built from a fixed tree and both builds run in one
job. The probe's own numbers (its resident pages at two frame counts) are the instrument, and an instrument
that changes between readings has not measured anything.

**A control that has not been proved to have done the thing is not a control.** The no-draw control read zero
for three runs because it finished inside one millisecond, before a sample could be placed. The control that
replaced it read 15,544 bytes a frame - and its own canvas line said `surface 0x0`, so it had uploaded nothing
for all 600 frames. Both were printed as evidence. The probe now reports what it actually did in its own
`mem did` line - frames presented, upload size, zero uploads, wall clock, tail frames - and the step refuses a
control whose uploads were of a zero-sized surface or whose frames all carry one device clock.

**A verdict must be falsifiable by its own samples.** The trim step printed "the heap did not move" beside two
samples 22,128 kB apart. Every verdict now names the numbers it rests on and refuses to speak when they
disagree with it: a fall with no collection line and no proof the loop was running says neither "it collected"
nor "it did not move".

## The frame loop's per-frame allocation: where it is and where it is not

**The presenting loop allocates nothing through the Ruu allocator.** The no-paint control built with the site
instrument at 200 and 400 frames reached 56 sites, none first allocated between the two, and the whole per-frame
total was **0.050 allocations a frame** - ten allocations across 200 frames, at `ruuf_main` through
`ruu_rt_concat`, which are the probe's own print strings. The drawing probe on the same job reached 507 sites and
1,344.440 allocations a frame. So the loop's ~16 kB a frame of Java heap is not a Ruu allocation, and the drawing
path's is.

**The 12-a-frame deep clone of `core::Txn` is an index into a live container, not a dying one.** Eight
`dclone_struct core::Txn` sites exist in the frame program; all eight load the element out of a `Vec` and clone it,
and the per-frame one is `let t = a.st.txns[si as uint64];` in `screens::txn_rows`, which runs once per visible row
per frame - twelve rows on the statistics screen. `a` is `&state::App`, so the container outlives the copy: this is
not the place-liveness gap (a store that dies in the same block), it is an owned local copy of an element read out
of a container that stays alive. `takes.js` tracks names, not places, so no rule in it can see this; whether
`let t = v[i]` where `t` is only read can become a borrow is a separate rule. The other seven sites are the same
shape, in `core::remove_at` twice, `core::month_desc`, `core::encode`, `state::idx_of_selected` twice and
`screens::detail`.

**M1's fixes, by function and allocator, 1,308.0 of the 1,344.44 a frame** (from the graphics lane, 11 Dec): the
Latin width memo in `shape::measure_ltr` 723.0 (`ttf::gpos_apply` 453.0 plus `ttf::pair_rec` 120.0, which is called
from inside it, plus `shape::codepoints` 27.0 and `shape::ltr_glyphs` 27.0); the memo hit path in `shape::lay_rtl`
115.0; `rem_pio2` returning through a `&mut` instead of a tuple 370.0; and the glyph mask cache 100.0
(`paths::new` 50.0 and `ttf::empty_pts` 50.0). What survives is 36.51 a frame and none of it is a language defect.
**Site ids are not comparable across trees** - the instrument numbers sites in IR-walk order and the same program
numbers differently (962 on the app tree, 640 on the main tree, 507 on this one) - so the check when M1 lands is
whether any `gpos_apply`, `pair_rec`, `lay_rtl` or `rem_pio2` site still has a per-frame rate, never whether a
particular id is gone.
