#!/bin/bash
# Device tests for the launch screen: what the window shows between the system splash and the
# program's first frame.
#
#   PACKAGE=dev.ruu.splashdemo bash tools/device-tests-splash.sh
#
# Env:
#   PACKAGE    the installed package (default dev.ruu.splashdemo, this lane's example)
#   OUT        where the evidence goes (default ./device-evidence)
#   ADB        adb to use (default: adb)
#   RUU_WAIT_S how long to wait for the wrapper's own log lines (default 30)
#
# WHY THIS EXISTS
#   A splash that never shows is not a missing splash. The theme is right - style/RuuSplash paints
#   windowBackground with the splash colour, and aapt2 shows it on the application - and the system
#   splash still disappears the moment the window draws. What the user saw was the window AFTER it:
#   a black root view and a black SurfaceView while Program.run() was starting up. So the assertions
#   are about the wrapper's own log lines, in order, rather than about a screenshot taken at the
#   right moment by luck:
#     splash: window background #<argb> (the splash colour, not black)
#     splash: launch cover up #<argb> over the surface before the program started
#   The first is the root view's background, the second is the view that covers the SurfaceView,
#   which punches a hole through the root: both have to be the splash colour, and the cover has to be
#   up before the program runs.
#
#   The cover is a view, not a paint on the surface, and the last two assertions are why. Painting
#   the surface meant SurfaceHolder.lockCanvas, which connects that Surface's buffer queue to the CPU
#   API; eglCreateWindowSurface then refuses the same queue with EGL_BAD_ALLOC, the renderer never
#   comes up, and the app reports size=0x0. So the renderer has to reach "gfx: up", and a cover
#   released before that is red: at head the frame counter read 1 for a swap that displayed nothing,
#   the wrapper released the launch screen on it, and the screen went black while every assertion
#   about colours passed.
#
# WHAT THIS DOES NOT PROVE
#   That the pixels a person sees are the splash colour - the screenshot in $OUT is evidence for a
#   human, not an assertion, because decoding it here would need an image library this lane does not
#   ship. The log order is what the wrapper can be held to.
#
# One PASS or FAIL line per assertion, and the exit status is non-zero if anything failed. A device
# whose app declares no splash has nothing to prove and SKIPs with that reason, exit 0.
set -uo pipefail

PACKAGE=${PACKAGE:-dev.ruu.splashdemo}
OUT=${OUT:-./device-evidence}
ADB=${ADB:-adb}
RUU_WAIT_S=${RUU_WAIT_S:-30}
mkdir -p "$OUT"

pass=0; fail=0; skip=0
ok() { pass=$((pass+1)); echo "PASS: $*"; }
no() { fail=$((fail+1)); echo "FAIL: $*"; }
sk() { skip=$((skip+1)); echo "SKIP: $*"; }
# Diagnostics go to stderr: everything the assertions read comes from stdout of the adb calls below,
# and a stray echo on stdout has been read as an answer before.
diag() { printf '%s\n' "$*" >&2; }

ruu_log() { "$ADB" logcat -d -s ruu:* 2>/dev/null; }

if ! "$ADB" shell pm list packages 2>/dev/null | grep -qx "package:$PACKAGE"; then
  sk "$PACKAGE is not installed, so there is no launch screen to test"
  echo "0 passed, 0 failed, 1 skipped"
  exit 0
fi
ok "the package $PACKAGE is installed"

"$ADB" logcat -c >/dev/null 2>&1
"$ADB" shell am force-stop "$PACKAGE" >/dev/null 2>&1
# The screenshot is taken with no sleep on purpose: it is the frame a person would see while the
# program is starting, which is the frame that used to be black.
"$ADB" shell am start -W -n "$PACKAGE/dev.ruu.app0.MainActivity" > "$OUT/start.txt" 2>&1
"$ADB" exec-out screencap -p > "$OUT/splash-early.png" 2>/dev/null
diag "early screenshot: $OUT/splash-early.png ($(wc -c < "$OUT/splash-early.png" 2>/dev/null || echo 0) bytes)"

# Wait for the wrapper's own lines rather than for a fixed time: the emulator this runs on draws a
# frame every few seconds, and a sleep long enough for that would be a sleep measuring the rasteriser.
i=0
while [ "$i" -lt "$RUU_WAIT_S" ]; do
  if ruu_log | grep -q 'splash: window background'; then break; fi
  sleep 1
  i=$((i + 1))
done
# The capture has to hold the frame that matters, not the first line that appeared: the launch cover
# comes down when the program presents a frame, which is later than the window background line by
# however long the program takes to start. Capturing at the first line and then asserting on the
# release would fail a slow build for being slow, so wait for the release or for the wrapper's own
# 20 s bound, whichever comes first. The bound is the wrapper saying it gave up, and that is a fact
# about the run rather than a gap in the capture.
wait_release() {
  local j=0
  while [ "$j" -lt "$RUU_WAIT_S" ]; do
    if ruu_log | grep -q 'splash: first frame presented\|splash: no frame after'; then return 0; fi
    sleep 1
    j=$((j + 1))
  done
  return 1
}
if ! wait_release; then
  diag "note: neither a released launch cover nor the wrapper's own bound appeared within ${RUU_WAIT_S}s"
fi
ruu_log > "$OUT/logcat-ruu.txt"

bg=$(grep -o 'splash: window background #[0-9a-f]*' "$OUT/logcat-ruu.txt" | head -1 | sed 's/.*#//')
if [ -z "$bg" ]; then
  no "the wrapper said nothing about the window background: this build is the one that leaves the root black"
elif ! printf '%s' "$bg" | grep -qE '^[0-9a-f]{8}$'; then
  # Eight hex digits or it is not an ARGB colour. The line used to read View.getSolidColor(), whose
  # body is "return 0;", so it reported #0 for a window that was the splash colour all along and the
  # assertion below passed on a number that was never a measurement.
  no "the window background line reported #$bg, which is not an ARGB colour: the wrapper is measuring something that cannot answer"
elif grep -q 'no splash declared' "$OUT/logcat-ruu.txt"; then
  # Nothing to hold and nothing to paint: an app that declares no splash is allowed to start black,
  # and this script has no business asserting anything about it. Said once, and the paint assertions
  # below are skipped rather than failed.
  nosplash=1
  sk "$PACKAGE declares no splash, so there is no launch screen to hold (window background #$bg)"
else
  if [ "$bg" = "ff000000" ]; then
    no "the window background is black (#$bg): the splash is followed by a black window"
  else
    ok "the window background is the splash colour (#$bg), not black"
  fi
fi

if [ "${nosplash:-0}" = "1" ]; then
  sk "no splash was declared, so there is no launch cover to check"
else
cover=$(grep -o 'splash: launch cover up #[0-9a-f]*' "$OUT/logcat-ruu.txt" | head -1 | sed 's/.*#//')
if [ -z "$cover" ]; then
  no "the launch cover never came up, so the SurfaceView is black until the program's first frame"
else
  ok "the launch cover came up #$cover before the program started"
  if [ "$cover" != "$bg" ]; then
    no "the launch cover (#$cover) and the window (#$bg) are different colours, so the launch screen changes colour mid-start"
  else
    ok "the launch cover and the window are the same colour (#$cover)"
  fi
  n=$(grep -c 'splash: launch cover up' "$OUT/logcat-ruu.txt")
  if [ "$n" = "1" ]; then
    ok "the cover came up once, on the first surface, not again on a later one"
  else
    no "the cover came up $n times: a later cover puts the splash colour over a running program"
  fi
fi
fi

# The renderer, and the order that matters: a launch cover released while the renderer never came up
# is a black screen that was called drawn. At head the frame counter read 1 for a swap that displayed
# nothing and the wrapper released the launch screen on it, so every colour assertion above passed
# while nothing had ever been displayed. This pair is the assertion that would have caught it.
# What a reader should look for in THIS capture, and where the EGL code actually is. The splash
# capture is short and comes from the splash app: it carries the wrapper's own renderer steps, but the
# EGL code is printed by the lifecycle capture, which runs the longer sequence. A failure message that
# points at a line which cannot be in the file being read is worse than one that says where to look.
hint="'gfx: eglCreateWindowSurface' repeating means the window surface was refused, and 'gfx swap: no EGL surface (bring-up failed)' means a swap found no surface. The EGL error code is in the lifecycle capture instead (tools/device-tests-lifecycle.sh, device-evidence/lifecycle/logcat.txt), where a build carrying the eglGetError line prints 'gfx: <call> failed (egl 0x...)'"
up=$(grep -n 'gfx: up' "$OUT/logcat-ruu.txt" | head -1 | cut -d: -f1)
rel=$(grep -n 'splash: first frame presented' "$OUT/logcat-ruu.txt" | head -1 | cut -d: -f1)
if [ -z "$up" ] && [ -n "$rel" ]; then
  no "the launch screen was released at line $rel and the renderer never came up: there is no 'gfx: up' line, so the frame that released it was never displayed. In this capture: $hint"
elif [ -z "$up" ]; then
  no "the renderer never came up: no 'gfx: up' line, so nothing the program drew reached the screen. In this capture: $hint"
else
  ok "the renderer came up ('gfx: up' at line $up)"
  if [ -n "$rel" ] && [ "$rel" -lt "$up" ]; then
    no "the launch cover was released at line $rel, before the renderer came up at line $up: the screen was handed back on a frame that was never displayed"
  elif [ -n "$rel" ]; then
    ok "the launch cover was released only after the renderer came up (release line $rel, gfx up line $up)"
  else
    no "the launch cover was still up after ${RUU_WAIT_S}s: no frame was presented, so the launch colour is still on the screen and the program has not drawn. A gate that passes by being slow is not a gate - if the fixed build really needs longer, raise RUU_WAIT_S in the job and say so"
  fi
fi

echo "$pass passed, $fail failed, $skip skipped"
[ "$fail" -eq 0 ]
