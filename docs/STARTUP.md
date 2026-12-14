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

The second is the platform's own `am start -W` TotalTime, recorded beside it for the same launch:
TotalTime starts when the launch is handled, before the process exists, so the app's number must be
*smaller* and within a few hundred milliseconds. A negative gap, or one past the bound, fails the
run. The app's clock and the platform's clock have to agree about what a millisecond is.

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
| `startup selftest pass=6 fail=0` on every launch | the parser reading the wrong field. The known answers include a command name with a space and a closing parenthesis, a truncated line, an empty line, and an uptime fraction that is not two digits |
| no pid after `am force-stop` | a warm start reported as a cold one |
| `cold_start_ms` at or above the floor (100 ms) | a process that was not cold, or a start that was not read |
| `pre_main_ms >= 0` | the ticks-per-second scale: the clock at entry cannot be earlier than the process start |
| `TotalTime - cold_start_ms` inside 0..600 ms | a units error, or the two clocks not measuring the same thing |
| the printed `cold_start_ms` equals `now_ms - start_ms` | a number that is not the difference of the instants it prints (pinned in `tests/android_startup.test.js`) |

The parser's known answers run on every launch, after the measurement has already been printed, so
the test cannot move the number it is testing.

## The bar

`STARTUP_BAR_MS` in `.github/workflows/android-startup.yml`. It is in the workflow and not in this
page on purpose: moving it is then a change with a diff, reviewed like any other.

**The bar today is 1200 ms, and it is provisional.** It was set from the only emulator evidence that
existed when the instrument landed: a bare Ruu app drawing one line cold-started in 747 / 899 / 981
ms min / median / max app-side share on this image (`docs/FRAME-BUDGET.md`), and this instrument
adds the process start in front of that share. A minimal program must come in under that, so 1200 ms
cannot fail a correct tree, and it does fail a tree that doubles.

**It tightens, and that is not optional.** Once three runs of this workflow are recorded, the bar
becomes the highest of their medians x 1.25, with the run ids written in the workflow beside the
number. A provisional bar that is never tightened is a bar that proves nothing.

**It moves only with evidence.** Raising it needs a recorded run id, the number that run measured,
and a reason that is not "the machine was busy". Lowering it needs a run that came in under the new
value. The rule is the same one the leak gate uses: a number changes when a measurement says so.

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
launch that was not cold, a number under the floor, a number past the bar - ends the run with a
message naming it.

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

- **The emulator is not a phone.** SwiftShader software-rasterises the surface, so the present step
  is the emulator's cost. The number is comparable with another run of this workflow on the same
  image, and with nothing else. A phone number needs a phone.
- **It is a floor, not an app.** No font, no shaping, no layout in the frame. See above.
- **10 ms resolution**, from the kernel's own centisecond fields.
- **Five runs, median.** The spread is reported with it (min and max in `startup.txt`), because an
  emulator's cold start varies run to run and one run is not a number.
- **One process per run.** A run whose process survived `am force-stop` fails rather than being
  reported as cold.
