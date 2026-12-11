#!/bin/bash
# The window that reports no insets at all: the app must still launch, and the padding must be set
# once when the reports start.
#
# The emulator always dispatches insets immediately, which is exactly why this phase exists: the
# branch the emulator never takes is the branch a device that reports insets late, differently or not
# at all will take, and that is the only plausible remaining difference between a green run here and a
# frozen phone there. The wrapper carries a hook for it: an intent extra that suppresses every inset
# dispatch for N ms. With it:
#
#   1. the app launches with the latch still open ("insets: no inset dispatch arrived within 1500 ms;
#      the surface is created with no padding and the first dispatch that arrives will set it"),
#      which is the full window - the app must appear, not wait;
#   2. when the suppression ends the first real dispatch sets the padding exactly once
#      ("insets applied #1 ... after N dispatches"), and the program keeps drawing after it.
#
# Every assertion is a line the app wrote. Nothing here is inferred from pixels; the screenshots are
# for the record.
set -uo pipefail

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"

PKG=com.moashraf.masrofy
COMP=$PKG/dev.ruu.app0.MainActivity
SHOTS=${SHOTS:-shots}
APK=${APK:-}
BLACKOUT_MS=${BLACKOUT_MS:-12000}
mkdir -p "$SHOTS"

fail() {
  echo "::error::$1"
  adbt logcat -d > "$SHOTS/logcat-insets-failure.txt" 2>&1 || true
  exit 1
}
say() { echo "--- $*"; }
log() { adbt logcat -d 2>/dev/null | tr -d '\r'; }
count_of() { log | grep -cF -- "$1"; }
wait_count() { # line, want (>=), seconds
  local i=0 n
  while [ "$i" -lt "$3" ]; do
    n=$(count_of "$1")
    [ "$n" -ge "$2" ] && return 0
    sleep 1; i=$((i+1))
  done
  return 1
}

command -v adbt >/dev/null || fail "adb is not on PATH (ANDROID_HOME=$ANDROID_HOME)"
[ -n "$APK" ] && [ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"

adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
adbt install -r "$APK" > "$SHOTS/insets-install.txt" 2>&1 || { cat "$SHOTS/insets-install.txt"; fail "the APK did not install"; }
adbt logcat -c || true

# Launch with every inset dispatch suppressed for BLACKOUT_MS.
adbt shell am start -W -n "$COMP" --ei ruu_inset_blackout_ms "$BLACKOUT_MS" > "$SHOTS/insets-launch.txt" 2>&1 \
  || { cat "$SHOTS/insets-launch.txt"; fail "am start failed"; }

as_check_wait "the launch carries the suppression hook" "the launch did not carry the suppression hook, so the no-dispatch path was not entered" 'test hook: every inset dispatch is suppressed for' 1 30
as_check_wait "the backstop fires when no inset ever arrives" "the backstop did not fire within 30 s: a window that never reports an inset left the app waiting instead of launching" 'insets: no inset dispatch arrived within' 1 30
say "the backstop fired: $(log | grep -o 'insets: no inset dispatch arrived within[^"]*' | head -1)"

# The app has to be on the screen, drawn, with the latch still open.
as_check_wait "the program draws with no inset report at all" "the program never drew a frame with the inset dispatch suppressed, so a window that reports nothing stops the app instead of launching it" 'masrofy frame' 1 40
say "the program drew with no inset report: $(log | grep -o 'masrofy frame [0-9]*' | head -1)"
adbt shell screencap -p /sdcard/insets-fullwindow.png >/dev/null 2>&1 && adbt pull /sdcard/insets-fullwindow.png "$SHOTS/insets_fullwindow.png" >/dev/null 2>&1 || true
as_check "the padding is not applied while no inset has been reported" "the padding was applied before any inset report arrived ($(count_of 'insets applied #') applications), so the latch was not open" [ "$(count_of 'insets applied #')" = "0" ]

# Now let the reports through: the padding must be set once, and only once.
as_check_wait "the first report after the suppression sets the padding" "the first inset report after the suppression did not set the padding within 40 s" 'insets applied #1' 1 40
say "the padding was set once the reports arrived: $(log | grep -o 'insets applied #1[^"]*' | head -1)"
sleep 4
n=$(count_of 'insets applied #')
as_check "the padding is applied exactly once" "the padding was applied $n times after the reports started; it must be applied once" [ "$n" = "1" ]
adbt shell screencap -p /sdcard/insets-padded.png >/dev/null 2>&1 && adbt pull /sdcard/insets-padded.png "$SHOTS/insets_padded.png" >/dev/null 2>&1 || true

# And the program still draws after the padding moved the surface under it.
t0=$(count_of 'touch: window raw=')
f0=$(log | grep -o 'frame [0-9][0-9]*' | sed 's/frame //' | sort -n | tail -1)
adbt shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
adbt shell input tap 540 300 >/dev/null 2>&1 || true
i=0
while [ "$i" -lt 15 ]; do
  [ "$(count_of 'touch: window raw=')" -gt "$t0" ] && break
  sleep 1; i=$((i+1))
done
as_check "the tap after the late padding reaches the app" "the tap after the late padding never reached the app" test "$(count_of 'touch: window raw=')" -gt "$t0"
i=0
f1=$f0
while [ "$i" -lt 15 ]; do
  f1=$(log | grep -o 'frame [0-9][0-9]*' | sed 's/frame //' | sort -n | tail -1)
  [ -n "$f1" ] && [ "$f1" -gt "${f0:-0}" ] && break
  sleep 1; i=$((i+1))
done
as_check "the program draws after the padding moved the surface" "the program received a touch after the late padding and drew no frame (frame ${f0:-none} -> ${f1:-none})" sc_frame_rose "$f1" "${f0:-0}"
say "after the late padding the program still draws: frame $f0 -> $f1 on a tap"

as_summary "the no-inset proof" 7
adbt logcat -d > "$SHOTS/logcat-insets.txt" 2>&1 || true
say "PASS insets: launched with no inset report at all, drew frame 1 anyway, then set the padding exactly once when the reports arrived and kept drawing"
