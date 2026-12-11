#!/usr/bin/env bash
# emu-startup: a cold start, from process start to the first frame the user can see, split into
# the stages between them.
#
#   tools/emu-startup.sh <apk> <package> [runs]
#
# Why this and not a new clock in the app: every boundary below is a line the wrapper or the
# runtime already prints (logcat tag "ruu"), and the process start is the platform's own
# am_proc_start event. The script only reads those timestamps and subtracts, so nothing here is
# a number the app reports about itself, and any line in the table can be traced back to the
# logcat file the run left behind.
#
# The stages, in the order they happen:
#
#   proc        am_proc_start: zygote fork, ART bring-up, class load, activity creation
#   onCreate    the wrapper's onCreate entry (init() sets its own clock here)
#   content     setContentView returned: view tree, files dir, run marker, theme, insets
#   lib         System.loadLibrary returned: dlopen + relocations + JNI_OnLoad
#   surface     surfaceCreated: the SurfaceView's buffer queue exists and the render thread starts
#   run         the render thread is inside Program.run (native ruu_run entry)
#   gfx         EGL up: display, config, context, window surface, makeCurrent
#   swap        the first eglSwapBuffers that returned 1 - the first frame the app has drawn
#   visible     the wrapper's launch cover came down, or (no splash declared) the same as swap
#
# The sum of the stages is (visible - proc). The parser says so when it does not add up, because
# a breakdown that does not sum is a story, not a measurement.
#
# Two things this driver learned the hard way on its first run, both of which produced numbers
# that looked fine and were not:
#   * logcat -b all -c does not reliably empty the buffers on this image, so a stale line from
#     the previous app can end the wait early and the dump then holds the wrong launch. Every
#     wait below is filtered to the pid of THIS launch, taken from its own am_proc_start.
#   * the first minutes after boot belong to Google Play services (indexing, emoji sync,
#     wallpaper updates). Measuring through that is measuring the emulator's housekeeping: the
#     driver settles first, and says how long it waited.
#
# What it is not: a phone. The emulator software-rasterises (SwiftShader), so the composite in
# these numbers is the emulator's cost. Label every number from here "emulator".

set -uo pipefail

# adb is not on PATH in a plain run step (the emulator script sets its own): resolve it the same
# way, or the first thing this script does is fail on a device that is actually there.
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
ADB="$ANDROID_HOME/platform-tools/adb"
[ -x "$ADB" ] || ADB="$(command -v adb || true)"

SHOTS=${SHOTS:-shots}
APK=${1:-}
PKG=${2:-}
RUNS=${3:-${RUNS:-5}}
SETTLE=${SETTLE:-90}
ACT=${ACT:-dev.ruu.app0.MainActivity}
mkdir -p "$SHOTS"
LOG="$SHOTS/startup.txt"
: > "$LOG"

say() { echo "$@" | tee -a "$LOG"; }
die() { echo "::error::$*" | tee -a "$LOG"; exit 1; }

[ -n "$APK" ] || die "usage: tools/emu-startup.sh <apk> <package> [runs]"
[ -f "$APK" ] || die "no APK at $APK"
[ -n "$PKG" ] || die "no package given"
[ -n "${ADB:-}" ] && [ -x "$ADB" ] || die "no adb at ${ADB:-<none>} and none on PATH (ANDROID_HOME=$ANDROID_HOME)"
"$ADB" get-state >/dev/null 2>&1 || die "adb has no device; boot the emulator first"

"$ADB" shell getprop ro.build.version.release | tr -d '\r' | sed 's/^/android_release=/' | tee -a "$LOG"
"$ADB" shell getprop ro.product.cpu.abilist | tr -d '\r' | sed 's/^/abilist=/' | tee -a "$LOG"
fps=$("$ADB" shell dumpsys display 2>/dev/null | tr -d '\r' | grep -oE 'fps=[0-9.]+' | head -1 | cut -d= -f2)
say "display fps=${fps:-unknown} (the emulator's, not a panel)"

"$ADB" install -r "$APK" > "$SHOTS/install.txt" 2>&1 || { sed -n 1,20p "$SHOTS/install.txt" | tee -a "$LOG"; die "the APK did not install"; }
say "installed $(basename "$APK") $(sha256sum "$APK" | cut -c1-16) package=$PKG"

# The system's own background work would otherwise be inside the measurement.
say "settling ${SETTLE}s after install before the first cold run"
sleep "$SETTLE"

proc_count() { "$ADB" logcat -d -b events 2>/dev/null | grep -c "am_proc_start.*$PKG"; }

i=0
while [ "$i" -lt "$RUNS" ]; do
  "$ADB" shell am force-stop "$PKG" >/dev/null 2>&1
  "$ADB" logcat -c >/dev/null 2>&1
  "$ADB" logcat -b events -c >/dev/null 2>&1
  sleep 1
  # Counted AFTER the clear, not before it: the clear is what makes the previous run's
  # am_proc_start disappear, so a count taken before it can never be beaten and every run after
  # the first waits 30 s for a process that already started. That is what happened on the run
  # that produced one usable measurement per app instead of five.
  before=$(proc_count)
  "$ADB" shell am start -W -n "$PKG/$ACT" > "$SHOTS/start-$i.txt" 2>&1

  # This launch's pid, from its own am_proc_start: the events buffer is not reliably cleared, so
  # "the newest line for this package" is the only safe identification.
  pid=""
  tries=0
  while [ "$tries" -lt 150 ]; do
    now=$(proc_count)
    if [ "$now" -gt "$before" ]; then
      pid=$("$ADB" logcat -d -b events 2>/dev/null | grep "am_proc_start.*$PKG" | tail -1 | sed -E 's/.*am_proc_start: \[[0-9]+,([0-9]+),.*/\1/')
      break
    fi
    sleep 0.2
    tries=$((tries + 1))
  done
  if [ -z "$pid" ]; then
    say "startup run=$i FAILED: no am_proc_start for $PKG after am start; see $SHOTS/start-$i.txt"
    i=$((i + 1))
    continue
  fi

  # Wait for THIS pid to present a frame (or bring the cover down), bounded at 60 s.
  tries=0
  while [ "$tries" -lt 300 ]; do
    if "$ADB" logcat -d -v threadtime 2>/dev/null | awk -v p="$pid" '$3==p' | grep -qE 'gfx: first swap|first frame presented'; then break; fi
    sleep 0.2
    tries=$((tries + 1))
  done

  "$ADB" logcat -d -v threadtime > "$SHOTS/main-$i.txt" 2>&1
  "$ADB" logcat -d -b events -v threadtime > "$SHOTS/events-$i.txt" 2>&1
  python3 tools/emu-startup-parse.py "$SHOTS/main-$i.txt" "$SHOTS/events-$i.txt" "$SHOTS/start-$i.txt" "$PKG" "$i" "$pid" | tee -a "$LOG"
  i=$((i + 1))
done

python3 tools/emu-startup-parse.py --summary "$LOG" "$PKG" | tee -a "$LOG"
say "artifacts: $LOG $SHOTS/main-*.txt $SHOTS/events-*.txt $SHOTS/start-*.txt"
