#!/bin/bash
# The emulator slope: bytes of resident memory the app's frame loop adds per frame, on the device,
# against a ceiling declared before anything is measured.
#
# Why resident memory: the block counters are host instruments (mtrack_live, the site table). What
# kills the app on his phone is bytes of RSS, and nothing has measured that per frame on the device.
#
# memprobe renders 600 frames of one screen and prints /proc/self/statm every 100. The slope is
# (resident at 600 - resident at 200) * 4096 / 400: the first 200 frames are the warm-up (atlas, glyph
# masks, shadow caches) and are not in the number. /proc/self/statm counts 4 KB pages, so one page of
# noise over 400 frames is 10 bytes a frame - small next to the ceiling, and the reason the window is
# 400 frames and not 40.
#
# THE CEILING IS DECLARED HERE, BEFORE THE MEASUREMENT:
#   * 219 bytes a frame is what this tree measures on the host at 5030a67 (the 200/400 subtraction
#     under mtrack_live, FB_SCREEN=0), so a clean build has 4.7x of room under 1024;
#   * 5,899 bytes a frame is what the leak it replaced measured on the host at fdea9741, so a return
#     to that behaviour fails here by 5.8x.
# A ceiling that a clean build passes and the old behaviour fails is the only kind worth writing.
CEILING_BYTES_PER_FRAME=1024
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
SHOTS=${SHOTS:-shots}
SLOPE_APK=${SLOPE_APK:-}
mkdir -p "$SHOTS"
fail() { echo "::error::$1"; exit 1; }
[ -n "$SLOPE_APK" ] || fail "no leak-slope APK was built, so nothing was run on the device"
[ -f "$SLOPE_APK" ] || fail "the leak-slope APK is not at $SLOPE_APK"

PKG=com.moashraf.masrofy.memprobe
echo "leak-slope: declared ceiling $CEILING_BYTES_PER_FRAME bytes a frame, window frame 200 to frame 600"
adb install -r "$SLOPE_APK" > "$SHOTS/slope-install.txt" 2>&1 \
  || { cat "$SHOTS/slope-install.txt"; fail "the leak-slope APK did not install"; }
mark=$(adb logcat -d 2>/dev/null | wc -l | tr -d ' \r')
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
adb shell am start -n "$PKG/dev.ruu.app0.MainActivity" > "$SHOTS/slope-start.txt" 2>&1 \
  || { cat "$SHOTS/slope-start.txt"; fail "the leak-slope probe did not start"; }
i=0
while [ "$i" -lt 180 ]; do
  adb logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | grep -q 'mem frame 600 ' && break
  i=$((i+1)); sleep 1
done
adb logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | tr -d '\r' \
  | sed -E 's/.*(mem (start|canvas|frame|done) )/\1/' | grep -E '^mem (start|canvas|frame|done) ' > "$SHOTS/slope.txt" || true
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
adb uninstall "$PKG" > "$SHOTS/slope-uninstall.txt" 2>&1 || true
src=$(git rev-parse HEAD 2>/dev/null || echo unknown)
harness=${GITHUB_SHA:-unknown}
{ echo "# slope harness=$harness source=$src slope_apk=$(shasum "$SLOPE_APK" 2>/dev/null | cut -d' ' -f1) run=${GITHUB_RUN_ID:-local} ceiling=$CEILING_BYTES_PER_FRAME"; cat "$SHOTS/slope.txt"; } > "$SHOTS/slope.hdr" && mv "$SHOTS/slope.hdr" "$SHOTS/slope.txt"
cat "$SHOTS/slope.txt"

# Every frame line the probe prints has to be here. A capture that keeps only the two lines the slope
# needs cannot tell a run that stopped at frame 300 from one that ran to 600, and that is the defect
# class this tree keeps finding: a proxy that reads like a measurement.
for f in 100 200 300 400 500 600; do
  grep -q "^mem frame $f " "$SHOTS/slope.txt" || fail "the capture has no line for frame $f, so the probe did not reach it"
done
res() { grep "^mem frame $1 " "$SHOTS/slope.txt" | sed -E 's/^mem frame [0-9]+ rss //; s/ shadow .*$//' | awk '{print $2}' | head -1; }
r200=$(res 200); r600=$(res 600)
[ -n "$r200" ] && [ -n "$r600" ] || fail "the resident pages could not be read off the frame 200 and 600 lines (200='$r200' 600='$r600')"
case "$r200$r600" in *[!0-9]*) fail "the resident figure is not a number (200='$r200' 600='$r600'), so a slope cannot be computed";; esac
delta_pages=$((r600 - r200))
slope=$((delta_pages * 4096 / 400))
echo "leak-slope: resident pages $r200 at frame 200, $r600 at frame 600, delta $delta_pages pages over 400 frames"
echo "leak-slope: measured $slope bytes a frame against the declared ceiling of $CEILING_BYTES_PER_FRAME"
grep '^mem frame 600 ' "$SHOTS/slope.txt" | sed 's/^/leak-slope: counters at frame 600: /'
if [ "$slope" -gt "$CEILING_BYTES_PER_FRAME" ]; then
  fail "the app grows $slope bytes of resident memory a frame on the device, over the declared ceiling of $CEILING_BYTES_PER_FRAME"
fi
echo "PASS leak-slope: $slope bytes a frame is at or under the declared ceiling of $CEILING_BYTES_PER_FRAME"
echo "leak-slope: 1 ran, expected 1"
