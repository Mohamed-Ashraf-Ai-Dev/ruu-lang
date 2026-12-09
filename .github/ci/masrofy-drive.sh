#!/bin/bash
# Masrofy on the emulator: install the release APK this run built, launch it, tap through every
# screen and screenshot each one.
#
# Coordinates are the app's own logical canvas. The program lays out on a 360-wide canvas whose
# height comes from the device aspect (main.ruu prints it as "masrofy surface WxH logical L"), and
# it scales touches by surface width, so every tap here is (logical x, logical y) times
# (surface width / 360). The canvas is 687 tall on a 1080x2063 fullscreen surface, not 780, which
# is why nothing below is a hardcoded device pixel: the first version of this script used
# 780-tall coordinates and tapped the wrong widgets on a 687-tall canvas.
set -uo pipefail

# emu-boot.sh puts the SDK tools on PATH for its own process only; a plain run step has neither
# adb nor the emulator on it, so resolve them here the same way that script does.
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

PKG=com.moashraf.masrofy
SHOTS=${SHOTS:-shots}
APK=${APK:-}
mkdir -p "$SHOTS"

fail() { echo "::error::$1"; exit 1; }

command -v adb >/dev/null || fail "adb is not on PATH (ANDROID_HOME=$ANDROID_HOME)"
[ -n "$APK" ] && [ -f "$APK" ] || fail "APK is not set or does not exist: '$APK'"

size=$(adb shell wm size | tr -d '\r' | awk -F': ' '/Physical size/{print $2; exit}')
[ -n "$size" ] || fail "wm size printed nothing, so the tap scale is unknown"
SW=${size%x*}
S=$(( SW / 360 ))
[ "$S" -ge 1 ] || fail "surface width $size is narrower than the 360-wide logical canvas"
echo "surface $size: one logical pixel is $S surface pixels"

adb logcat -c || true
adb install -r "$APK" > "$SHOTS/install.txt" 2>&1 || { cat "$SHOTS/install.txt"; fail "the APK did not install"; }
cat "$SHOTS/install.txt"

adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$SHOTS/launch.txt" 2>&1 \
  || { cat "$SHOTS/launch.txt"; fail "monkey could not launch $PKG"; }

# Wait for the app's own first frame, not for a sleep: the log line is the proof it drew.
i=0
until adb logcat -d | grep -q 'masrofy frame 1'; do
  i=$(( i + 1 ))
  [ "$i" -ge 45 ] && fail "the app never logged a frame"
  sleep 1
done
echo "first frame after ~${i}s"

# The logical canvas height the app chose for this surface, straight from its own log.
LH=$(adb logcat -d | tr -d '\r' | sed -n 's/.*masrofy surface [0-9]*x[0-9]* logical \([0-9][0-9]*\).*/\1/p' | tail -1)
[ -n "$LH" ] || fail "the app did not print its logical canvas size"
echo "logical canvas 360x${LH}"
sleep 3

# The app's surface is not the whole screen: on this AVD it sits at y=145 inside a 2340-tall
# screen (132px of it is below the surface), and the app maps a raw touch to its own canvas by
# subtracting that offset. Without it every tap landed 48 logical pixels high, which is why the
# first two runs produced screenshots one screen behind the tap: the tap meant for the seed
# button hit the feature list above it. The offset is in the app's own touch log line, so it is
# read from there rather than assumed: tap a corner first, then ask the app what it received.
# The probe has to land inside the surface (it starts 145px down, so a tap at y=2 never reaches
# the app), and on a spot with no handler: logical y=52 is above the app mark on the welcome screen.
adb shell input tap 540 300 >/dev/null || true
sleep 3
OFFY=$(adb logcat -d | tr -d '\r' | sed -n 's/.*rootOnScreen=0,\([0-9][0-9]*\).*/\1/p' | tail -1)
[ -n "$OFFY" ] || fail "the app never logged where its surface sits on screen"
echo "surface offset on screen: y=${OFFY}"

# Layout, in logical pixels, from state.ruu. Every value that depends on the canvas height is
# derived from LH here rather than assumed to be the 780 of the host renderer.
FAB_X=44;  FAB_Y=$(( LH - 112 ))          # fab_rect: pad+28, tab_y-72+28
TAB_Y=$(( LH - 34 ))                       # tab_y + tab_h/2
KEY_Y0=$(( LH - 456 ))                     # keypad_rect row 0 centre
KEY_ROW=$(( 70 ))                          # keypad row pitch
SAVE_Y=$(( LH - 156 ))                     # save_rect centre
DELETE_Y=$(( LH - 72 ))                    # delete button centre
SEED_Y=$(( 540 * (LH * 1000 / 780) / 1000 + 31 ))   # welcome(): the button scales with the canvas

tap() { adb shell input tap $(( $1 * S )) $(( $2 * S + OFFY )) >/dev/null || true; sleep "${3:-12}"; }
shot() {
  adb exec-out screencap -p > "$SHOTS/$1.png" || true
  bytes=$(stat -c %s "$SHOTS/$1.png" 2>/dev/null || echo 0)
  [ "$bytes" -gt 20000 ] || fail "screenshot $1 is $bytes bytes: nothing was drawn"
  echo "shot $1: $bytes bytes"
}

shot 01_welcome
tap 180 "$SEED_Y" 12      # ابدأ ببيانات تجريبية: seed data and open the home screen
shot 02_home
tap "$FAB_X" "$FAB_Y" 12  # the + button
tap 66 "$KEY_Y0" 1       # 1
tap 66 $(( KEY_Y0 + 2 * KEY_ROW )) 1   # 7
tap 180 $(( KEY_Y0 + KEY_ROW )) 1      # 5
tap 180 201 1.5          # مواصلات chip
shot 03_add
tap 180 "$SAVE_Y" 12      # حفظ
shot 04_home_added
tap 180 "$TAB_Y" 12       # tab: الإحصائيات
shot 05_stats
tap 60 "$TAB_Y" 12        # tab: الإعدادات
shot 06_settings
tap 180 128 12            # المظهر الداكن
shot 07_settings_light
tap 300 "$TAB_Y" 12       # tab: الرئيسية
shot 08_home_light
tap 180 412 12            # the first row in the list
shot 09_detail
tap 180 "$DELETE_Y" 12    # حذف الحركة, the first press asks to confirm
shot 10_detail_confirm
tap 180 "$DELETE_Y" 12    # the second press deletes it
shot 11_home_after_delete

adb shell dumpsys package "$PKG" | tr -d '\r' | grep -E 'versionName|primaryCpuAbi|firstInstallTime' > "$SHOTS/package.txt" 2>&1 || true
echo "abilist: $(adb shell getprop ro.product.cpu.abilist | tr -d '\r')" >> "$SHOTS/package.txt"
adb logcat -d > "$SHOTS/logcat.txt" 2>&1 || true
grep -i masrofy "$SHOTS/logcat.txt" > "$SHOTS/app-log.txt" || true
cat "$SHOTS/app-log.txt"

grep -q 'masrofy font_ok true' "$SHOTS/app-log.txt" || fail "the Amiri font did not load in the app"
grep -q 'masrofy surface_hash' "$SHOTS/app-log.txt" || fail "the app never read back its own surface"
echo "masrofy ran and drew every screen"
