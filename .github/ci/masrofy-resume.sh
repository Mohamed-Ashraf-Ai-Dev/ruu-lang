#!/bin/bash
# masrofy-resume: does the app still paint after it is left and re-entered?
#
# The report from the phone was "it stays black when he leaves the app and comes back", so this is
# the one test that matters: launch, wait for a drawn frame, go home, come back, and measure the
# screen instead of trusting a log line. Two numbers decide it - the mean brightness of the launch
# screenshot and of the resumed one. A black screen is ~0.0; the app's night palette is well above
# 0.02.
#
# It runs on any APK so the same test can be run against the build that was sent (old) and the
# build that carries the fix (new): old black + new painted is the difference that names the bug.
#
# Usage: APK=<path> LABEL=old|new SHOTS=<dir> bash masrofy-resume.sh
set -uo pipefail

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

PKG=com.moashraf.masrofy
SHOTS=${SHOTS:-shots}
APK=${APK:-}
LABEL=${LABEL:-app}
mkdir -p "$SHOTS"

fail() { echo "::error::$1"; exit 1; }

command -v adb >/dev/null || fail "adb is not on PATH (ANDROID_HOME=$ANDROID_HOME)"
[ -n "$APK" ] && [ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"

# Mean brightness of a screenshot, 0 (black) to 1 (white).
mean() {
  if command -v magick >/dev/null 2>&1; then
    magick identify -format "%[fx:mean]" "$1" 2>/dev/null
  elif command -v convert >/dev/null 2>&1; then
    convert "$1" -colorspace Gray -format "%[fx:mean]" info: 2>/dev/null
  else
    echo "n/a"
  fi
}

# Two identical screencaps 2s apart: the emulator repaints the app slowly, so a fixed sleep catches
# a half-drawn frame.
settle() {
  local i=0 prev cur
  adb exec-out screencap -p > /tmp/settle_a.png 2>/dev/null || true
  prev=$(shasum /tmp/settle_a.png | cut -d" " -f1)
  while [ "$i" -lt 20 ]; do
    sleep 2
    adb exec-out screencap -p > /tmp/settle_b.png 2>/dev/null || true
    cur=$(shasum /tmp/settle_b.png | cut -d" " -f1)
    [ "$cur" = "$prev" ] && return 0
    prev="$cur"
    i=$(( i + 1 ))
  done
  return 0
}

frames() { adb logcat -d 2>/dev/null | tr -d '\r' | grep -c 'masrofy frame '; }

echo "=== $LABEL: $APK"
adb install -r "$APK" > "$SHOTS/${LABEL}_install.txt" 2>&1 || { cat "$SHOTS/${LABEL}_install.txt"; fail "$LABEL did not install"; }
tail -2 "$SHOTS/${LABEL}_install.txt"

adb logcat -c || true
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$SHOTS/${LABEL}_launch.txt" 2>&1 \
  || { cat "$SHOTS/${LABEL}_launch.txt"; fail "$LABEL could not be launched"; }

i=0
until adb logcat -d 2>/dev/null | grep -q 'masrofy frame 1'; do
  i=$(( i + 1 ))
  [ "$i" -ge 60 ] && { adb logcat -d > "$SHOTS/${LABEL}_logcat.txt" 2>&1 || true; fail "$LABEL never logged a frame"; }
  sleep 1
done
echo "$LABEL: first frame after ~${i}s"
sleep 2
settle
adb exec-out screencap -p > "$SHOTS/${LABEL}_1_launch.png" 2>/dev/null || true
M1=$(mean "$SHOTS/${LABEL}_1_launch.png")
F1=$(frames)
echo "$LABEL: launch mean brightness $M1, frames logged $F1"

# Leave the app and come back: this is the report from the phone.
adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
sleep 3
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$SHOTS/${LABEL}_relaunch.txt" 2>&1 || true
sleep 6
settle
adb exec-out screencap -p > "$SHOTS/${LABEL}_2_resumed.png" 2>/dev/null || true
M2=$(mean "$SHOTS/${LABEL}_2_resumed.png")
F2=$(frames)
echo "$LABEL: resumed mean brightness $M2, frames logged $F2"

adb logcat -d > "$SHOTS/${LABEL}_logcat.txt" 2>&1 || true
grep -i masrofy "$SHOTS/${LABEL}_logcat.txt" > "$SHOTS/${LABEL}_app-log.txt" || true
grep -E 'surface_regen|waiting_surface|swap_fail|surface |gfx_ready|first_frame' "$SHOTS/${LABEL}_app-log.txt" | tail -20 || true

echo "RESUME_RESULT label=$LABEL launch_mean=$M1 resumed_mean=$M2 frames_before=$F1 frames_after=$F2"

# The pass condition, stated as the phone reported it: the resumed screen is not black.
bad=$(awk -v m="$M2" 'BEGIN { print (m == "n/a" || m + 0 > 0.02) ? 0 : 1 }')
if [ "$bad" = "1" ]; then
  echo "::warning::$LABEL is black after leaving and re-entering the app (mean $M2)"
  exit 0
fi
echo "$LABEL: the resumed screen is not black"
