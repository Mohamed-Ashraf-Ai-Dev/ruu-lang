#!/bin/bash
# Three photographs of a running app, two seconds apart.
#
# WHY MORE THAN ONE. A tear is a frame-level artefact: the frame that is wrong may be every other
# frame, or one in ten, and a single capture two seconds after launch can miss it and read as clean.
# The app stage already takes one picture; this takes three, spaced, so a moving artefact has three
# chances to be in one of them and a reader can compare them against each other.
#
# It proves nothing by itself - it is evidence for a person to look at - so it exits 0 unless the
# device cannot be reached at all, which is exit 2: a precondition, not a verdict about the app.
set -uo pipefail
# ADB IS NOT ON PATH IN THIS STEP. The emulator workflow adds only zig to GITHUB_PATH, so a device
# script that runs after it finds no adb and would report a wiring failure as a fact about the app.
# Resolve it from the SDK the job installed before giving up.
ADB="${ADB:-}"
if [ -z "$ADB" ]; then
  if command -v adb >/dev/null 2>&1; then ADB=adb
  elif [ -n "${ANDROID_HOME:-}" ] && [ -x "$ANDROID_HOME/platform-tools/adb" ]; then ADB="$ANDROID_HOME/platform-tools/adb"
  elif [ -n "${ANDROID_SDK_ROOT:-}" ] && [ -x "$ANDROID_SDK_ROOT/platform-tools/adb" ]; then ADB="$ANDROID_SDK_ROOT/platform-tools/adb"
  else ADB=adb
  fi
fi
if [ -n "${RUU_DEVICE_OUT:-}" ]; then OUT="$RUU_DEVICE_OUT/shots"; else OUT="shots/naql"; fi
mkdir -p "$OUT" shots
command -v "$ADB" >/dev/null 2>&1 || { echo "PRECONDITION: adb is not on PATH"; exit 2; }
[ "$("$ADB" get-state 2>/dev/null | tr -d '\r')" = "device" ] || { echo "PRECONDITION: adb is not pointed at a booted device"; exit 2; }
i=1
while [ "$i" -le 3 ]; do
  sleep 2
  if "$ADB" exec-out screencap -p > "$OUT/shot-$i.png" 2>/dev/null && [ -s "$OUT/shot-$i.png" ]; then
    cp "$OUT/shot-$i.png" "shots/naql-shot-$i.png"
    echo "shot $i: $(wc -c < "$OUT/shot-$i.png") bytes"
  else
    echo "note: shot $i produced nothing"
  fi
  i=$((i + 1))
done
echo "DEVICE SHOTS: $(ls -1 "$OUT"/shot-*.png 2>/dev/null | wc -l) pictures in $OUT"
exit 0
