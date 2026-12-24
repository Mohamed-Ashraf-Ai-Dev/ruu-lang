#!/bin/bash
# mawaqit's alarm, on a device or an emulator: the app's headline feature, proved end to end.
#
# What it proves, and why each step is here:
#   0. the app arms an EXACT alarm on launch and says which kind the platform gave it - "inexact"
#      would mean the system reserved the right to move the adhan, and the app prints the difference
#      instead of assuming the good one;
#   1. the alarm is really held by the system, read back from `dumpsys alarm`;
#   2. it fires with the app's process GONE - a notification that only appears while the app runs
#      proves the activity, not the alarm;
#   3. the notification is really posted, read back from the system's own notification service;
#   4. the app's own times are still right on this device: the launch line carries the 35-row fixture
#      result, so a device that computes different numbers than the host cannot pass this script.
#
# It exits non-zero with a named reason on the first failed step and writes its log to
# $SHOTS/mawaqit-alarm.txt. Needs adb (or ANDROID_HOME/ANDROID_SDK_ROOT) and, when no APK is in
# out/, node and the repo root.
#
# NOT RUN YET: this machine has no adb, no emulator image and no /dev/kvm. It is written to the
# method tools/alarm-run.sh already uses, and the first emulator run is what turns it into evidence.
set -uo pipefail

SHOTS=${SHOTS:-shots}
mkdir -p "$SHOTS"
LOG="$SHOTS/mawaqit-alarm.txt"
PKG=dev.ruu.mawaqit
FIRE_MIN=2               # the throwaway alarm's delay, in minutes
FIRE_WAIT=240            # seconds to wait for it, with slack for a slow emulator
TITLE="اختبار التنبيه"

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
export PATH="${ANDROID_HOME:-/usr/local/lib/android/sdk}/platform-tools:$PATH"

say() { echo "$@" | tee -a "$LOG"; }
fail() { say "::error::$*"; exit 1; }

command -v adb >/dev/null 2>&1 || fail "adb is not on PATH: this script proves an alarm on a device, and there is none here"
adb get-state >/dev/null 2>&1 || fail "no device or emulator is attached to adb"

# --- build and install -------------------------------------------------------
apk=$(ls out/*mawaqit*.apk 2>/dev/null | head -1)
if [ -z "$apk" ] && command -v node >/dev/null 2>&1; then
  say "== build the app"
  node bin/ruu.js build android apps/mawaqit/main.ruu --out=out >>"$SHOTS/mawaqit-build.txt" 2>&1 || true
  apk=$(ls out/*mawaqit*.apk 2>/dev/null | head -1)
fi
[ -n "$apk" ] || fail "no mawaqit APK in out/ and it could not be built: the alarm check did not run"
say "== install $apk"
adb uninstall "$PKG" >/dev/null 2>&1 || true
out=$(adb install -r -t "$apk" 2>&1)
say "$out"
case "$out" in *Success*) ;; *) fail "install of $apk failed: $out" ;; esac
adb shell dumpsys package "$PKG" 2>/dev/null | grep -E "versionCode|primaryCpuAbi" | head -3 | tee -a "$LOG"

# --- 0. launch it, and read what it says about its own numbers and its alarms --
adb logcat -b all -c >/dev/null 2>&1 || true
adb shell "run-as $PKG sh -c 'mkdir -p files; echo fire $FIRE_MIN > files/mawaqit_test.txt'" \
  || fail "cannot write files/mawaqit_test.txt (is the APK debuggable?)"
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
adb shell am start -n "$PKG/dev.ruu.app0.MainActivity" --es ruu_mode program >>"$LOG" 2>&1 || fail "am start failed"

i=0
line=""
while [ "$i" -lt 120 ]; do
  line=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'mawaqit start ' | tail -1)
  [ -n "$line" ] && break
  sleep 2
  i=$((i + 2))
done
[ -n "$line" ] || fail "the app never printed its start line within 120s: it did not reach its own frame loop"
say "start: $line"
case "$line" in
  *"alarm armed="*) ;;
  *) fail "the start line carries no alarm result: '$line'" ;;
esac
case "$line" in
  *"kind=exact"*) say "the platform accepted an exact alarm" ;;
  *"kind=inexact"*) fail "the platform downgraded the adhan to an INEXACT alarm: on this image the exact-alarm permission or the SCHEDULE_EXACT_ALARM entry is missing, so the time would drift" ;;
  *) fail "the start line does not say whether the alarm is exact: '$line'" ;;
esac

# The device's own arithmetic, not just a frame: the same 35 rows the host checks.
fixture=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'mawaqit fixture rows=' | tail -1)
say "fixture: $fixture"
case "$fixture" in
  *"rows=35 bad=0"*) ;;
  *) fail "on this device the app's times disagree with the independent source: '$fixture'" ;;
esac

surface=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'mawaqit surface=' | tail -1)
say "surface: $surface"
case "$surface" in
  *"surface=1080x"*|*"surface=1440x"*) ;;
  *) fail "the app did not report a real 1080-class surface: '$surface'" ;;
esac

# --- 1. the throwaway alarm, held by the system ------------------------------
say "== the alarm the system holds for $PKG"
held=$(adb shell dumpsys alarm 2>/dev/null | grep -F "$PKG" | head -10)
printf '%s\n' "$held" | tee -a "$LOG"
[ -n "$held" ] || fail "the system holds no alarm for $PKG after the app armed one"

# --- 2. the app is closed when it rings --------------------------------------
say "== close the app and wait for it"
adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
sleep 2
adb shell am kill "$PKG" >/dev/null 2>&1 || true
sleep 2
pid=$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r')
if [ -n "$pid" ]; then
  adb shell "run-as $PKG kill -9 $pid" >/dev/null 2>&1 || adb shell kill -9 "$pid" >/dev/null 2>&1 || true
  sleep 1
  pid=$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r')
fi
[ -z "$pid" ] || fail "the app is still running (pid $pid) after the kill: a fire now would not prove the alarm works with the app closed"

# --- 3. the notification really exists --------------------------------------
say "== wait for the fire and read the notification back from the system"
i=0
notif=""
while [ "$i" -lt "$FIRE_WAIT" ]; do
  notif=$(adb shell dumpsys notification --noredact 2>/dev/null | grep -F "$TITLE" | head -3)
  [ -n "$notif" ] && break
  sleep 5
  i=$((i + 5))
done
[ -n "$notif" ] || fail "the alarm never produced a notification for '$TITLE' within ${FIRE_WAIT}s with the app closed"
printf '%s\n' "$notif" | tee -a "$LOG"

# --- 4. leave nothing armed for a person's phone ----------------------------
adb shell "run-as $PKG sh -c 'rm -f files/mawaqit_test.txt'" >/dev/null 2>&1 || true
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true

say "mawaqit alarm: OK (emulator-confirmed on the image this ran on, never device-confirmed)"
