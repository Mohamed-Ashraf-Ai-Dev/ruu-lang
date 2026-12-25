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
| the APK builds for arm64-v8a and x86_64 with the manifest permissions derived from the program | **host-verified** | `ruu build android`, 31 s |
| the layout arithmetic puts six rows above the bar on eleven screen sizes | **arithmetic only** | `proof/layout_test.ruu`; nothing in that file draws a pixel, and only one of the eleven sizes has ever been on a screen |
| 1080x2340 - the one size the emulator draws - is laid out correctly | **NOT YET** | the run's screenshot is the first evidence; the harness forces `wm size 1080x2400` and `wm density 440`, so read its `mawaqit surface raw=` line before believing either number |
| 360x568, 320x480, 720x1080, and the other seven sizes | **arithmetic only** | the layout lane measured the first three on the pre-0012 code and found the last row under the bar; `app::fit_k` is what answers them now, and that answer is a calculation until a device draws one |
| it installs, draws Arabic at the phone's own resolution, and arms exact alarms | **NOT YET** | needs the `android-emulator` workflow; nothing here claims it |
| the notification arrives with the app closed | **NOT YET** | `proof/alarm-fire.sh` is written for it and has never run |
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

The harness forces `wm size 1080x2400` and `wm density 440` before it captures anything, so on a live
run at k = 3 the lines read:

```
mawaqit surface raw=1080x2400 ready=1 fallback=0 draw=1080x2400 k=3
kitface ok=true chain=<n> rtl=true face=<id> rtlface=<id> px=...
mawaqit timing font_ms=<n>
mawaqit perm notify=<state> alarm=<state>
mawaqit work rearm=<true|false>
mawaqit frame=1 screen=0 t_ms=<n>
mawaqit start city=mansoura method=egyptian date=2026-12-25 minute=<n> next=<n> alarm armed=<n> kind=exact cancelled=<n>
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
a split-screen window that shrinks the surface is what the resize path answers. There is no scrolling
because there is nothing to scroll to: the six rows are computed from the height that is actually
left (`app::list_layout`), and the whole design is scaled to the surface by `app::fit_k`, which takes
the smaller of width/360 and height/800, so a short window gets a smaller complete screen instead of a
cropped one.

`armed=N kind=exact` is the platform's own answer to `alarm_set`: `exact` means the alarm fires at the
time asked for, anything else means the system reserved the right to move it. The screen never shows
these words; it shows the Arabic line below.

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
