# mawaqit — prayer times for Egypt, computed on the phone

"مواقيت": today's six times for a governorate you pick, the countdown to the next prayer, the qibla
bearing, and an exact alarm for every prayer still ahead so the phone says "حان الآن وقت صلاة..."
when the time comes — with the app closed. Everything is computed on the device from the sun's
position: no network, no table of times, nothing asked of a server.

```sh
node bin/ruu.js run apps/mawaqit/proof/selftest.ruu --module-root=apps/mawaqit   # the host proof
sh apps/mawaqit/proof/proof.sh                                                   # all of it, plus a red run
node bin/ruu.js build android apps/mawaqit/main.ruu --out=out                     # the APK
```

## What it does

- six times a day — الفجر، الشروق، الظهر، العصر، المغرب، العشاء — for one of nine governorates:
  القاهرة، الإسكندرية، المنصورة، طنطا، بورسعيد، أسيوط، الأقصر، أسوان، مرسى مطروح
- the next prayer, its time, and a countdown that moves every minute; the list highlights it
- the qibla bearing in degrees from true north, in eight sectors
- a settings screen: city, calculation method (الهيئة المصرية العامة للمساحة / رابطة العالم الإسلامي /
  أم القرى / حنفي), adhan notifications on or off, 12- or 24-hour clock
- settings persist in the app's own `mawaqit.txt`
- an exact alarm per remaining prayer, re-armed on every launch, on every settings change, at the day
  roll, and by a twelve-hour background job that runs the program with no surface at all - so a phone
  that is not opened still gets its adhan, today's remaining prayers and tomorrow whole
- Arabic throughout, shaped by Ruu's own shaper and drawn with the phone's own faces — the APK ships
  no font

## What it does NOT do

- **no network at all.** There is no server to trust for a time the sun already answers.
- **no hijri date.** The header shows the Gregorian date only.
- **no adhan audio of its own.** The alarm is the system's notification; the app has no sound file
  and no full-screen adhan screen.
- **no location detection.** The place is picked from a list, so the app never asks for the location
  permission. A governorate list is honest about what it is; a GPS fix would be a different claim.
- **no widget, no watch, no notification actions.**
- **the background re-arm has never run.** It is the one path with no host equivalent: the wrapper
  starts the program with no surface, which only a device or an emulator does. Until the emulator run
  says otherwise, "the alarms keep themselves armed for days" is a design, not a result.
- **not seen on a screen yet.** See the evidence levels below: the app is host-verified and built,
  and the emulator run is the next step, not a claim.

## The proof that matters

The load-bearing thing in a prayer-times app is a time. So the times are held to an independent
implementation, on every row, not on a sample:

- `proof/prayer_times.fixture` — what `api.aladhan.com` answered for **5 places × 7 dates**
  (method 5 = Egyptian General Authority of Survey, school 0 = Shafi), including both Egyptian DST
  change dates. `proof/fetch_fixture.sh` re-fetches it; the URL, method and fetch date are in the
  file's own header.
- `proof/fixture_test.ruu` — every row against `prayer::times_for`, within 2 minutes. Today: **35
  rows, 0 disagreements, worst gap 1 minute.**
- `proof/prayer_times_astral.fixture` — **a second independent source**, because two implementations
  can share a mistake and then agree: astral's NOAA solar position, with Asr found by bisecting the
  sun's own elevation instead of by the hour-angle formula the app uses. Same 35 rows, same two
  minutes. Today: **35 rows, 0 disagreements, worst gap 1 minute** — and the two sources are held to
  the app independently of each other.
- `proof/proof.sh` — regenerates the embedded fixture, fails if the committed copy differs, runs the
  tests, runs the selftest, and then **moves one row by 30 minutes and requires the run to fail.**
  A check nobody has watched go red is not a check.
  **A proof that asserts the layout is not a proof that anything is on the screen.** Every check in
  this file was green on the build whose first device frame was wordless - `layout_test` asserted
  rectangles, the fixture asserted arithmetic, and nothing looked at a pixel. `proof/frame_render.ruu`
  is the answer: it calls the same `screen::draw_main` the phone calls and prints the frame.
  **It takes about 77 seconds**, and about 67 of those are the text-fit selftest parsing two fonts on
  the interpreter - that is why the width check is a `run` and not a `test`. Tolerable on every push;
  if that number creeps up, it is this step and not the fixture.
- The same check is compiled into the APK (`fixture.ruu` + `fixture_data.ruu`) and runs at launch, so
  the device run asserts the numbers, not just that a frame appeared.

What the fixture pins, and why each row is there: the equinox and the solstice (the two extremes of
the day length), the two DST change dates (an hour of error would show as an hour), a winter date,
and five places from Matruh in the west to Aswan in the south — longitude and latitude each move the
answer on their own.

## Evidence levels

| claim | level | how |
| --- | --- | --- |
| the six times match two independent implementations, 35 rows each | **host-verified** | `sh apps/mawaqit/proof/proof.sh` |
| the next prayer, countdown, settings round trip, alarm instants | **host-verified** | `proof/selftest.ruu`, `proof/fixture_test.ruu` (6 tests) |
| the APK builds for arm64-v8a and x86_64 with the manifest permissions derived from the program | **host-verified** | `ruu build android`, 31 s. **The device run does not confirm either ABI**: its step 14 could not record a `primaryCpuAbi` ("emulator not reachable"), so nothing here says the emulator ran the x86_64 slice |
| the layout arithmetic puts six rows above the bar on 855 surfaces, and on the eleven phone shapes | **arithmetic only** | `proof/layout_test.ruu`; nothing in that file draws a pixel, and only one of the 855 has ever been on a screen |
| no size needs scrolling, because a row's type never falls under 11 dp | **arithmetic only** | the same file's `type sweep` and `type <w>x<h>` columns: worst 13.8 units over 855 surfaces, and 12.0 dp at the tightest 16:9-or-taller screen, where the 11 dp floor holds. The density column is a table keyed by pixel width, not a reading from a device |
| a 3:2 tablet surface reaches 10.0 dp of row type, and a 320x480 4:3 panel 9.0 dp, and the app does not scroll | **arithmetic only, recorded not asserted** | 0028 put the row type on the design's 14 units, which is a smaller number than the old 20/62-of-the-row-height gave on short-for-width surfaces: 720x1080 (3:2) is 10.0 dp and 320x480 is 9.0 dp, both printed by `proof/layout_test.ruu` and held to those numbers. A 3:2 tablet is a device class this app could meet, so this is the line to read before claiming it fits one; the fix, if it matters, is scrolling and it is not written |
| a string wider than its slot is cut with an ellipsis, and every place name fits the tightest header | **host-verified, real faces** | `proof/textfit_selftest.ruu` parses the Plex and Amiri faces and measures; it is a `run`, not a `test`, because a test gets five seconds and two font parses cost more. Nothing is drawn |
| the one size the emulator draws is laid out correctly | **device-verified, on a pre-0012 build** | run 1: the screenshot is **1080x2340**, and the app's own line says it drew into **1080x2063** - the other 277 px are system bars. Those are two different numbers and neither is the 1080x2400 the harness forces, so the forced size did not take on that run. `k=3` both ways, so the layout is the 16:9-tall one this table's arithmetic assumed |
| 360x568, 320x480, 720x1080, and the other seven sizes | **arithmetic only** | the layout lane measured the first three on the pre-0012 code and found the last row under the bar; `app::k_for` and the row floor are what answer them now, and that answer is a calculation until a device draws one |
| anything about a screen that is not 1080x2340 | **NOT YET** | the AVD is `pixel_5` at 1080x2340, which is **19.5:9** (2340/1080 = 2.167), not the 16:9 this table said before run 1 corrected it - and it is the one shape where the layout was never broken. A single profile certifies a single size; the CI lane is adding a device input, and until a run draws a 3:2 profile, every 3:2 claim here is arithmetic |
| the app measures its own cold start on every launch and shows it, process start to first presented frame | **host-verified arithmetic, NOT YET on a device** | `startup.ruu` takes the process start from the wrapper's `startup start <ms>` channel event (`android.os.Process.getStartUptimeMillis()`, the kernel's process start on CLOCK_MONOTONIC) and the end from `os::monotonic_ms()` read immediately after the first swap, then prints `mawaqit cold_start_ms=.. pre_main_ms=.. app_ms=.. plausible=..` and draws the number in the settings footer. `proof/startup_test.ruu` holds the arithmetic to 18 known answers, including the clock mix - a realtime end against a monotonic start lands in the trillions and `plausible` answers false, so the ten-second bound is a clock check as well as a hang check. The wrapper half is in the same commit (15 lines: the process start emitted on the channel and logged, plus `startup` in the service list). Rebuilding the dex needs a JDK and an Android SDK with d8, which this machine does not have, so the APK that proves it comes from the android-tests job or a machine with both; the app degrades honestly to `cold_start_ms=-1 plausible=0` and no footer line on a wrapper that predates it |
| how the app feels once it is up: frame rate, drag smoothness, tap response | **NOT YET** | the lines exist (`mawaqit fps`, `mawaqit slow_frame`) and are off in the shipped build; the first numbers come from a measurement build (`const PERF` flipped) on a device |
| text is drawn where it is laid out | **host-verified, real faces** | `proof/frame_render.ruu` draws the app's own `screen::draw_main` with the kit's faces and prints a luminance map; a manual tool, not part of `proof.sh`, because it needs the llvm backend and the host shim |
| the app draws a frame on Android 13+ before anything asks for the window | **NOT YET** | the API 34 run photographed black with the dialog on it; the request now happens after the first swap, and the first run that can show it is the one after this commit |
| the same text on a phone | **NOT YET** | the first device frame drew every string at y = 0; the fix is verified by the frame above and by nothing on a device yet. The third run is the first that can show words inside their cards |
| it installs, draws, and arms exact alarms | **device-verified, on a pre-0012 build, API 30** | run 1, API 30, pid 7407 (an API 30 green says nothing about the Android 14 phone this is for): `mawaqit surface=1080x2063 k=3 ready=1`, `mawaqit start ... alarm armed=5 kind=exact`, `gfx first swap ok=1 glerr=0`, and `mawaqit fixture rows=35 bad=0 worst=1` - the fixture sweep passed on the device, not only in the harness |
| the status line on a device that denied notifications tells the truth | **NOT YET** | run 1 printed `notify=denied_permanently` and the build it photographed still had the pre-0012 line, which reported the app's toggle. So that picture is the defect, not the fix; the third run is the one that can show 0012's Arabic line saying the system is blocking it |
| the notification arrives with the app closed | **NOT YET** | `proof/alarm-fire.sh` is written for it and has never run. Run 1 cannot speak to it either: notifications were denied permanently on that device, so nothing about a delivered alarm was exercised |
| the twelve-hour job re-arms with no surface | **NOT YET** | no host equivalent exists; the emulator run's `mawaqit work rearm=` line is the first evidence |
| anything on a real phone | **NOT YET** | his phone is for milestones |

## How it is put together

| file | what is in it |
| --- | --- |
| `prayer.ruu` | the sun: Julian day, declination, equation of time, hour angles, Asr's shadow factor, the qibla bearing; civil-date arithmetic; the zone offset for a date; formatting |
| `app.ruu` | settings encode/decode, the local clock, the date line, and the alarm plan (which slots, at which epoch milliseconds) — no canvas, so all of it runs on a host |
| `places.ruu` | the nine governorates and their coordinates |
| `fixture.ruu`, `fixture_data.ruu` | the independent source's rows, and the check that runs on the device |
| `main.ruu` | the frame loop, the drawing, touch, and the platform's alarm calls |
| `proof/` | the fixture, its fetcher, its generator, the tests, the selftest, the red-run script |

Drawing is at the surface's real size: the canvas is the screen (1080×2340 on a Pixel-class phone),
every size is a logical unit multiplied by `k = width / 360`, and the frame is blitted 1:1. There is
no 360-px canvas stretched up.

Text is `kitfont::build_device` — the phone's own face chain, resolved at run time, with the Arabic
face chosen by capability (the first face with a glyph for U+0627) rather than by position. The
launch line prints `kitface ok=... chain=... rtl=...`, so a device run fails on `ok=false` instead of
looking at a picture and hoping.

## The launch line (what a device run asserts)

The harness asks for `wm size 1080x2400` and `wm density 440` before it captures anything. On run 1
that did not take: the screenshot was 1080x2340 and the app's surface was 1080x2063, so read the app's
own surface line rather than the harness's intent. What run 1 actually printed, on API 30, is below -
the pre-0012 format, which is why it has no `raw=`/`fallback=` and no `draw_ms=`:

```
mawaqit surface=1080x2063 k=3 ready=1
mawaqit start city=mansoura method=egyptian date=2026-12-25 minute=286 next=0 alarm armed=5 kind=exact
mawaqit fixture rows=35 bad=0 worst=1  t_ms=2840
mawaqit frame=1 screen=0 t_ms=2756 / frame=10 t_ms=3425 / frame=60 t_ms=7047
gfx first swap ok=1 glerr=0
mawaqit perm notify=denied_permanently, perm alarm=granted
```

On the build this repository now carries, the same launch prints:

```
mawaqit surface raw=<w>x<h> ready=1 fallback=0 draw=<w>x<h> k=3
kitface ok=true chain=<n> rtl=true face=<id> rtlface=<id> px=...
mawaqit timing font_ms=<n>
mawaqit perm notify=<state> alarm=<state>
mawaqit perf=<0|1>
mawaqit work rearm=<true|false>
mawaqit start city=mansoura method=egyptian date=2026-12-25 minute=<n> next=<n> alarm pending
mawaqit frame=1 screen=0 draw_ms=<n> t_ms=<n>
mawaqit alarm armed=<n> kind=<exact|inexact|mixed> cancelled=<n> t_ms=<n>
mawaqit fixture rows=35 bad=0 worst=1 t_ms=<n>
```

Read the surface line as two facts, not one: `raw=` is what the surface reported and `fallback=` is 1
when it reported nothing usable and the app drew at 1080x2340 instead. **`fallback=1` means nothing
drew**; a run whose only number is 2340 is a run that never had a surface. `kind=` is the worst answer
across every alarm armed - `exact`, `inexact`, or `mixed` when the platform gave different answers for
different prayers - so one word cannot be true of the first prayer and false of the rest.

A surface that changes size is re-laid out, not drawn at the old one: the app re-reads the surface
every frame and prints `mawaqit resize raw=... draw=... fallback=... k=... frame=<n>` when it moves,
rebuilding the type at the new scale. The phone is locked to portrait on purpose (`"orientation":
"portrait"` in `ruu.json`), so a sensor rotation does nothing and the screen cannot end up sideways;
a split-screen window that shrinks the surface is what the resize path answers.

The scale is `app::k_for`: the tighter of width/360 and height/640, because the design grid is
360x640 and a 3:2 screen handed a 640-unit-tall composition for a 540-unit-tall surface drew its last
rows under the buttons. On every 16:9-or-taller phone the width is the tighter one, so nothing about
the drawing on those changes. The row height then comes from the space that is actually left
(`app::list_layout`), and the design's 34-unit row floor is a preference rather than a licence: when
it would push the last row past the bar, the screen wins, and `rows_bottom <= bar_top` is the one
guarantee the layout keeps - on 855 surfaces, not on eleven.

**There is no scrolling, and this is the arithmetic that says so.** The rule was: fit the screen
where the text stays legible, scroll only where it would not. A row's type never falls below 13.8
design units anywhere in the 855-surface sweep (320-1440 wide, 480-3200 tall), and on the eleven
phone shapes it lands between 12.0 and 16.0 dp at the density each surface's own pixel width implies.
The tightest are the 3:2 phones - 320x480, 360x568 and 720x1080 - at 12.0 dp, one dp above the floor.
So the scroll code does not exist. `proof/layout_test.ruu` prints both columns (`type sweep` and
`type <w>x<h>`) and fails if either drops under 11.

Text that does not fit its slot is cut, not spilled: `fittext::fit` measures through the same shaped
chains the drawing uses and cuts at the last code point that fits, with an ellipsis. The header is the
case that forced it - the place name is drawn from the left margin and the title from the right on the
same line - so the name's budget is the line minus the title's own width (`app::name_budget`). The
first version measured the prefix and the ellipsis separately and gave a 453-pixel slot a 466-pixel
string, because an Arabic letter takes a different form depending on what follows it; the candidate is
now measured as it will be drawn.

`armed=N kind=exact` is the platform's own answer to `alarm_set`: `exact` means the alarm fires at the
time asked for, anything else means the system reserved the right to move it. The screen never shows
these words; it shows the Arabic line below.

## Where the words go, and the bug that put them at the top

The first device frame had a correct layout and no readable text: every string was drawn along the top
edge, glyphs perfectly shaped and piled on each other. The cause was one unit. `kitfont::draw_rtl_chain`
and `draw_ltr_chain` take BOTH coordinates in 1/256 px - the parameter is `y_base_fp` and the fixed-point
calls say so - and this app multiplied only x by 256 and passed the baseline in pixels. A base of 120 px
drew at 0.47 px, so every line landed at y = 0 and every surface looked empty.

Two things changed, and the second is the one worth keeping:

- the app calls `kitfont::draw_line_chain`, which takes pixels for both coordinates, converts inside,
  and picks the direction and the ascent from the string. `screen::text` is now one line.
- the screen lives in `screen.ruu`, a module with no entry point, so `proof/frame_render.ruu` can call
  the same `draw_main` the phone calls with the kit's own faces and print a luminance map of the frame.
  That is how the fix was checked without an emulator, and it is the check that was missing before: the
  proof could pass while nothing on the screen had words.

## The surfaces

Measured off the first device frame: the card sat 1.14:1 against the page and the next-prayer row
1.20:1 against the card, so no card had a visible edge and the row that answers the app's only question
looked like the five below it. The text was never the problem (ink 15.3:1, muted 6.2:1, gold 8.4:1), so
only the surfaces moved:

| surface | colour | against |
| --- | --- | --- |
| page | `#0A0F18` | - |
| card | `#2A364C` | 1.58:1 on the page, with the ring for the edge |
| next-prayer row | `#4E6284` | 1.85:1 on the card |
| ring | `#5C6E8A` | 3.7:1 on the page: every card's and both buttons' edge |
| muted text | `#B0BCCE` | 6.3:1 on the card |
| gold | `#E8C474` | 7.3:1 on the card |

The ring is drawn as a rounded rect in the ring colour with the fill inset by two units: a card fill
alone cannot reach 3:1 against a page this dark without turning the screen grey, and lifting the fill
that far would drop the muted text under 4.5:1. The buttons get the same ring, because a button the
same value as the page behind it is a button a person has to find.

## Draw, present, then ask

On API 34 the app's first launch was a black screen with the notification dialog on it: the app got
its surface, built its fonts, printed its start line, and then the dialog took the window at
`onPause` before the first swap. Its own log never reached `frame=1`. The same code drew in 2.7 s on
API 30, where there is no such permission to ask for.

So nothing that can take the window runs before the first frame is presented. The order is:

1. read the permission states (no dialog, safe anywhere),
2. draw and present the first frame,
3. if notifications are wanted and not granted, ask once - the dialog now has the app behind it,
4. arm the alarms,
5. print `mawaqit perm_request notify=<state> after_frame=1` and `mawaqit alarm ...`.

Exact alarms are never requested at launch: that route opens a Settings screen, which would take the
window for the same reason, so it stays on the tap where the person can see what it is for.

And a denial has to leave a working app with a visible state, because on 13+ a denial is the ordinary
first-run outcome. The status line under the countdown says which of the two is in the way, and the
settings row now reports the device rather than the toggle: مفتوح when granted, موقوف من النظام when
denied, ممنوع من النظام when no dialog will come back, غير مصرح في البناء when the build never asked.
The app keeps computing times and arming alarms either way.

## How the app reports how it feels

A screenshot says what the app looks like and nothing about whether it is smooth. So the frame loop
carries its own numbers, and the launch says which build is speaking:

- `mawaqit frame=<1|10|60> ... draw_ms=<n> t_ms=<n>` - always printed. Three lines, not per frame: the
  first frame is what a run measures against the launcher's own start line, and `draw_ms` is what the
  drawing itself cost.
- `mawaqit fps n=<frame> dt_ms=<n> fps100=<n>` - once a second, behind the flag below. A drag of the
  list produces a frame rate the log carries.
- `mawaqit slow_frame n=<frame> draw_ms=<n>` - any frame over 24 ms names itself instead of being
  averaged away. Also behind the flag.
- `mawaqit perf=<0|1>` - which build this is, so a run never has to guess whether the lines it is
  looking for exist in the APK it photographed.

**The flag is `const PERF` in `main.ruu`.** It ships `false`: the release build writes nothing per
frame. A measurement build is that one line flipped to `true` and rebuilt; the launch then reads
`mawaqit perf=1`.

## What the screen says about notifications

The status line under the countdown reports the device, not the app's intention, in Arabic only:

| the device's state | the line |
| --- | --- |
| the toggle is off | تنبيه الأذان مغلق |
| POST_NOTIFICATIONS denied | التنبيهات موقوفة من النظام - افتح الإعدادات |
| POST_NOTIFICATIONS denied permanently | التنبيهات ممنوعة من النظام - افتح إعدادات التطبيق |
| exact alarms not granted | التنبيهات بوقت تقريبي - اضغط لضبط الوقت الدقيق |
| nothing armed | لا توجد تنبيهات مضبوطة |
| all of it granted and alarms armed | التنبيهات مضبوطة |

When a tap can fix it the line is drawn in gold, and the tap asks for the missing grant, re-arms and
re-reads the state; the frame loop also re-reads the exact-alarm state once a second, so a grant given
in the system settings while the app was in the background is noticed and the alarms are re-armed
rather than waiting for the next launch. No permission dialog is raised at launch: the launch path only
reads the states, because a dialog over the first frame is a dialog on the screenshot.

## What would have to break

- **the times**: a row drifts past two minutes — `proof.sh` goes red, and so does the launch line.
- **the zone**: an offset read at the wrong side of a DST change moves five prayers by an hour on two
  of the seven fixture dates.
- **the alarm plan**: a prayer already past would be armed for tomorrow's instant, or a slot the sun
  never reaches would be armed at midnight; `plan_alarms` is host-tested and skips both.
- **the text**: the device gives no face → `kitface ok=false` and the launch line says so; the
  fallback is not silent.
- **the surface**: a 360-px assumption would print `surface=360x...` and fail the assertion that
  reads the real width.
