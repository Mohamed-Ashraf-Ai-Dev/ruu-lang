#!/bin/bash
# Boots the cached AVD ourselves and waits for a usable system.
#
# reactivecircus/android-emulator-runner runs its own `adb shell input keyevent 82` after
# boot, BEFORE its `script:` input, and that call dies with ServiceNotFoundException whenever
# the input service lags the boot broadcast. The failure is inside the action, so nothing in
# the workflow can retry it, and it cost runs on an otherwise healthy snapshot. Booting the
# AVD directly removes that dependency: we wait for the service ourselves (the same wait
# emu.sh already does per input call), and the keyevent is a best-effort line we control.
#
# Expects the AVD cache to be restored already (see the AVD cache / create steps above the
# call site). EMU_OPTS overrides the emulator flags per workflow.

set -uo pipefail

avd=$(basename "$(ls -d "$HOME"/.android/avd/*.avd 2>/dev/null | head -1)" .avd)
if [ -z "$avd" ] || [ ! -d "$HOME/.android/avd/$avd.avd" ]; then
  echo "::error::no AVD found under ~/.android/avd; the AVD cache step must run first"
  exit 1
fi
echo "booting AVD: $avd"

EMULATOR="$ANDROID_HOME/emulator/emulator"
[ -x "$EMULATOR" ] || EMULATOR="$ANDROID_SDK_ROOT/emulator/emulator"
"$EMULATOR" -avd "$avd" ${EMU_OPTS:--no-window -gpu swiftshader_indirect -noaudio -no-boot-anim -camera-back none} >/tmp/emulator.log 2>&1 &

adb wait-for-device
i=0
until [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do
  i=$((i + 1))
  if [ "$i" -ge 180 ]; then
    echo "::error::emulator did not report sys.boot_completed within 360s"
    exit 1
  fi
  sleep 2
done
echo "boot completed after ~$((i * 2))s"

# The input service lags boot_completed; this is the wait the action never gave us.
i=0
until adb shell service check input 2>/dev/null | grep -q found; do
  i=$((i + 1))
  if [ "$i" -ge 120 ]; then
    echo "::error::input service never reported 'found'"
    exit 1
  fi
  sleep 1
done
echo "input service up after ${i}s"
adb shell input keyevent 82 || true
