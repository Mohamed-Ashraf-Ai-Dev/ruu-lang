#!/bin/bash
# Runs the two demo APKs in the emulator and captures screenshots.
#
# Called from the emulator workflows as a single line (`bash .github/ci/emu.sh`) because
# reactivecircus/android-emulator-runner feeds each line of its `script:` input to a separate
# `sh -c`, so a multi-line `for` loop dies with "Syntax error: end of file unexpected".
#
# Everything this produces is emulator-confirmed, never device-confirmed.

set -uo pipefail

SHOTS=${SHOTS_DIR:-shots}
mkdir -p "$SHOTS"

# The default AVD for these images comes up at 320x640. Set a phone-sized display so the
# screenshots are comparable with the 1080x2400 captures from real devices, and so the demos
# lay out the way they are meant to. This is also a live resize, which the runtime is supposed
# to survive.
adb shell wm size 1080x2400 >/dev/null 2>&1 || true
adb shell wm density 420 >/dev/null 2>&1 || true
sleep 2

{
  echo "abilist: $(adb shell getprop ro.product.cpu.abilist | tr -d '\r')"
  echo "sdk: $(adb shell getprop ro.build.version.sdk | tr -d '\r')"
  echo "model: $(adb shell getprop ro.product.model | tr -d '\r')"
  echo "wm size: $(adb shell wm size | tr -d '\r')"
  echo "wm density: $(adb shell wm density | tr -d '\r')"
} | tee "$SHOTS/abilist.txt"

for f in out/*.apk; do
  echo "== install $f" | tee -a "$SHOTS/install.txt"
  adb install -r -t "$f" 2>&1 | tee -a "$SHOTS/install.txt"
done

# shoot <package> <activity> <png> <seconds-to-draw>
shoot() {
  pkg=$1
  act=$2
  png=$3
  wait_s=$4
  adb logcat -c >/dev/null 2>&1 || true
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adb shell am start -n "$pkg/$act" 2>&1 | tee -a "$SHOTS/launch.txt" || true
  sleep "$wait_s"
  adb exec-out screencap -p > "$SHOTS/$png" || true
  adb logcat -d > "$SHOTS/logcat-$pkg.txt" 2>&1 || true
  adb shell run-as "$pkg" cat files/steps.txt > "$SHOTS/$pkg-steps.txt" 2>/dev/null || true
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
}

shoot dev.ruu.kitdemo dev.ruu.app0.MainActivity kit.png 25
shoot dev.ruu.gpu2 dev.ruu.app0.MainActivity gpu.png 45

ls -l "$SHOTS"
# A missing or tiny screenshot means the app never drew: say so loudly, but do not fail the
# step, because the artifact is still worth having.
for p in kit gpu; do
  sz=$(stat -c %s "$SHOTS/$p.png" 2>/dev/null || echo 0)
  echo "$p.png: $sz bytes"
  if [ "$sz" -lt 10000 ]; then
    echo "::warning::$p.png looks empty ($sz bytes)"
  fi
done
