#!/bin/bash
# Masrofy on the emulator: install the release APK this run built, launch it, tap through every
# screen and screenshot each one.
#
# Coordinates are the app's own logical canvas: the program lays out on a 360-wide canvas and
# scales touches by surface width (main.ruu), so a tap is a logical coordinate times
# (surface width / 360). Nothing here is a pixel guess about one particular device.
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

LH=$(( SH * 360 / SW ))
K=$(( LH * 1000 / 780 ))
# the welcome screen scales its buttons with the canvas height, the same way the app does
SEED_Y=$(( 540 * K / 1000 + 31 ))
echo "logical canvas 360x${LH}, seed button at y=${SEED_Y}"

tap() { adb shell input tap $(( $1 * S )) $(( $2 * S )) >/dev/null || true; sleep "${3:-4.5}"; }
shot() {
  adb exec-out screencap -p > "$SHOTS/$1.png" || true
  bytes=$(stat -c %s "$SHOTS/$1.png" 2>/dev/null || echo 0)
  [ "$bytes" -gt 20000 ] || fail "screenshot $1 is $bytes bytes: nothing was drawn"
  echo "shot $1: $bytes bytes"
}

adb logcat -c || true
adb install -r "$APK" > "$SHOTS/install.txt" 2>&1 || { cat "$SHOTS/install.txt"; fail "the APK did not install"; }
cat "$SHOTS/install.txt"

adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 > "$SHOTS/launch.txt" 2>&1 \
  || { cat "$SHOTS/launch.txt"; fail "monkey could not launch $PKG"; }

# Wait for the app's own first frame, not for a sleep: the log line is the proof it drew.
i=0
until adb logcat -d | grep -q 'masrofy frame 1'; do
  i=$(( i + 1 ))
  [ "$i" -ge 45 ] && fail "the app never logged a frame; see $SHOTS/logcat.txt"
  sleep 1
done
echo "first frame after ~${i}s"
sleep 3

shot 01_welcome
tap 180 "$SEED_Y" 6   # ابدأ ببيانات تجريبية: seed data and open the home screen
shot 02_home
tap 44 668 5          # the + button
tap 66 324 1          # 1
tap 66 464 1          # 7
tap 180 394 1         # 5
tap 180 201 1.5       # مواصلات chip
shot 03_add
tap 180 624 6         # حفظ
shot 04_home_added
tap 180 746 6         # tab: الإحصائيات
shot 05_stats
tap 60 746 6          # tab: الإعدادات
shot 06_settings
tap 180 128 6         # المظهر الداكن
shot 07_settings_light
tap 300 746 6         # tab: الرئيسية
shot 08_home_light
tap 180 412 6         # the first row in the list
shot 09_detail
tap 180 708 5         # حذف الحركة, the first press asks to confirm
shot 10_detail_confirm
tap 180 708 6         # the second press deletes it
shot 11_home_after_delete

adb shell dumpsys package "$PKG" | tr -d '\r' | grep -E 'versionName|primaryCpuAbi|firstInstallTime' > "$SHOTS/package.txt" 2>&1 || true
echo "abilist: $(adb shell getprop ro.product.cpu.abilist | tr -d '\r')" >> "$SHOTS/package.txt"
adb logcat -d > "$SHOTS/logcat.txt" 2>&1 || true
grep -i masrofy "$SHOTS/logcat.txt" > "$SHOTS/app-log.txt" || true
cat "$SHOTS/app-log.txt"

grep -q 'masrofy font_ok true' "$SHOTS/app-log.txt" || fail "the Amiri font did not load in the app"
grep -q 'masrofy surface_hash' "$SHOTS/app-log.txt" || fail "the app never read back its own surface"
grep -q 'masrofy surface 1080x' "$SHOTS/app-log.txt" || echo "::warning::the surface is not 1080 wide; see $SHOTS/app-log.txt"
echo "masrofy ran and drew every screen"
