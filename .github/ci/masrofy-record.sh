#!/bin/bash
# Record what a build does to its surface over ninety seconds. This asserts nothing and always
# exits 0: it is the evidence run for a build that predates the inset fix, so a report can say what
# that build did in numbers instead of describing it.
#
# It samples the app's own log every five seconds: the program's frame number (only a presented
# frame moves it), how many times the wrapper re-applied its inset padding, how many times the
# SurfaceView reported a new surface, and whether the gfx layer gave up with "no EGL surface
# (bring-up failed)". A build that rebuilds its surface on a timer and then stops presenting shows
# up as frames stuck at one number while the other three keep climbing.
set -uo pipefail

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

PKG=com.moashraf.masrofy
COMP=$PKG/dev.ruu.app0.MainActivity
SHOTS=${SHOTS:-shots}
APK=${APK:-}
SECONDS_TO_WATCH=${SECONDS_TO_WATCH:-90}
mkdir -p "$SHOTS"

say() { echo "--- $*"; }
log() { adb logcat -d 2>/dev/null | tr -d '\r'; }
cnt() { log | grep -cF -- "$1"; }
frames() { log | grep -o 'frame [0-9][0-9]*' | sed 's/frame //' | sort -n | tail -1; }
# The wrapper's own line for a new surface. The tag is padded in logcat ("ruu     : surface 1080x2138"),
# so this matches on the message alone; the first version anchored on "ruu: " and counted 0 in run
# 48470399043 while the app was plainly logging its surface.
surfaces() { log | grep -cE 'surface [0-9]+x[0-9]+$'; }

command -v adb >/dev/null || { echo "::error::adb is not on PATH"; exit 1; }
[ -n "$APK" ] && [ -f "$APK" ] || { echo "::error::APK is not set or does not exist: '$APK'"; exit 1; }

adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
adb logcat -c || true
adb install -r "$APK" > "$SHOTS/record-install.txt" 2>&1 || { cat "$SHOTS/record-install.txt"; echo "::error::the APK did not install"; exit 1; }
say "installed $(basename "$APK"), $(stat -c%s "$APK" 2>/dev/null || echo '?') bytes"
adb shell am start -W -n "$COMP" > "$SHOTS/record-launch.txt" 2>&1 || say "am start reported an error, the log will say what happened"

# Wait for the first frame BEFORE anything is timed or tapped. Run 48472370799 tapped at 30 s while
# the app was still in EGL bring-up (its first frame arrived at ~45 s) and not one touch reached it,
# so the run could not say whether the build responds to a finger - the question it existed for.
i=0
until log | grep -q 'masrofy perf .* frame [0-9]'; do
  i=$((i+1)); [ "$i" -ge 120 ] && break
  sleep 1
done
first_frame_s=$i
say "first frame ${first_frame_s}s after launch"
handoffs=$(log | grep -c 'gfx: surface replaced')
upfail=$(log | grep -c 'eglMakeCurrent failed')
ready=$(log | grep -o 'gfx_ready 1 after [0-9]* tries' | head -1)
say "before the timeline: surface hand-offs ${handoffs}, EGL bring-up failures ${upfail}, ${ready:-no gfx_ready line}"

: > "$SHOTS/record-timeline.txt"
t=0
while [ "$t" -le "$SECONDS_TO_WATCH" ]; do
  # A tap every twenty seconds, now that the program has drawn at least once: an idle canvas app
  # presents nothing, so without a touch the timeline cannot tell a frozen program from an idle one.
  if [ "$t" -gt 0 ] && [ $((t % 20)) -eq 0 ]; then
    adb shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
    adb shell input tap 540 300 >/dev/null 2>&1 || true
    say "tapped at ${t}s"
    sleep 1
  fi
  f=$(frames); ins=$(cnt 'insets l='); sf=$(surfaces); up=$(cnt 'bring-up failed')
  tou=$(cnt 'touch: window raw=')
  sw=$(log | grep -o 'swap #[0-9][0-9]*' | tail -1)
  printf '%3ds frame=%-4s insets=%-3s surface_changes=%-3s bringup_failed=%-2s touches=%-2s last_swap=%s\n' \
    "$t" "${f:-none}" "$ins" "$sf" "$up" "$tou" "${sw:-none}" >> "$SHOTS/record-timeline.txt"
  sleep 5
  t=$((t+5))
done
cat "$SHOTS/record-timeline.txt"

adb logcat -d > "$SHOTS/logcat-record.txt" 2>&1 || true
say "logcat-record.txt: $(wc -l < "$SHOTS/logcat-record.txt") lines"

first=$(sed -n '1s/.*frame=\([^ ]*\) .*/\1/p' "$SHOTS/record-timeline.txt")
last=$(tail -1 "$SHOTS/record-timeline.txt" | sed -n 's/.*frame=\([^ ]*\) .*/\1/p')
ins=$(cnt 'insets l='); sf=$(surfaces); up=$(cnt 'bring-up failed'); tou=$(cnt 'touch: window raw=')
say "RECORD: first frame ${first_frame_s}s after launch; frame ${first} -> ${last} over ${SECONDS_TO_WATCH}s with a tap every 20 s, inset dispatches ${ins}, surface changes ${sf}, touches ${tou}, bring-up failures ${up}"
if [ "$tou" = "0" ]; then
  say "RECORD: no touch reached the app, so this run says nothing about whether the build responds to a finger"
elif [ "$first" = "$last" ]; then
  say "RECORD: touches reached the app and the frame number did not move: the program received input and presented nothing"
else
  say "RECORD: touches reached the app and the program presented frames after them"
fi
exit 0
