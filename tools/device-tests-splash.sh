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
#   RUU_WAIT_S how long to wait for the wrapper's own log lines (default 8)
#
# WHY THIS EXISTS
#   A splash that never shows is not a missing splash. The theme is right - style/RuuSplash paints
#   windowBackground with the splash colour, and aapt2 shows it on the application - and the system
#   splash still disappears the moment the window draws. What the user saw was the window AFTER it:
#   a black root view and a black SurfaceView while Program.run() was starting up. So the assertions
#   are about the wrapper's own log lines, in order, rather than about a screenshot taken at the
#   right moment by luck:
#     splash: window background #<argb> (the splash colour, not black)
#     splash: painted #<argb> on the surface before the program started
#   The first is the root view's background, the second is the SurfaceView, which punches through the
#   root: both have to be the splash colour, and the paint has to happen before the program runs.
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
RUU_WAIT_S=${RUU_WAIT_S:-8}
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
ruu_log > "$OUT/logcat-ruu.txt"

bg=$(grep -o 'splash: window background #[0-9a-f]*' "$OUT/logcat-ruu.txt" | head -1 | sed 's/.*#//')
if [ -z "$bg" ]; then
  no "the wrapper said nothing about the window background: this build is the one that leaves the root black"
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
  sk "no splash was declared, so there is no surface paint to check"
else
painted=$(grep -o 'splash: painted #[0-9a-f]*' "$OUT/logcat-ruu.txt" | head -1 | sed 's/.*#//')
if [ -z "$painted" ]; then
  no "the surface was never painted with the splash colour, so the SurfaceView is black until the program's first frame"
else
  ok "the surface was painted #$painted before the program started"
  if [ "$painted" != "$bg" ]; then
    no "the surface (#$painted) and the window (#$bg) are different colours, so the launch screen changes colour mid-start"
  else
    ok "the surface and the window are the same colour (#$painted)"
  fi
  n=$(grep -c 'splash: painted' "$OUT/logcat-ruu.txt")
  if [ "$n" = "1" ]; then
    ok "the surface was painted once, on the first surface, not again on a later one"
  else
    no "the surface was painted $n times: a later paint puts the splash colour over a running program"
  fi
fi
fi

echo "$pass passed, $fail failed, $skip skipped"
[ "$fail" -eq 0 ]
