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
# Expects the AVD to exist already (cache restore or an explicit avdmanager create).
# EMU_OPTS overrides the emulator flags per workflow.

set -uo pipefail

# The action used to put the SDK tools on PATH; a plain run step has neither adb nor the
# emulator on it. ANDROID_HOME is the standard on the hosted runners, ANDROID_SDK_ROOT the
# older name - resolve adb explicitly instead of trusting the export.
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
export PATH="${ANDROID_HOME:-/usr/local/lib/android/sdk}/platform-tools:${ANDROID_HOME:-/usr/local/lib/android/sdk}/emulator:$PATH"
ADB="$ANDROID_HOME/platform-tools/adb"

boot_fail() {
  echo "::error::$1"
  echo "ANDROID_HOME=${ANDROID_HOME:-<empty>}"
  echo "ANDROID_SDK_ROOT=${ANDROID_SDK_ROOT:-<empty>}"
  echo "PATH=$PATH"
  echo "== platform-tools =="
  ls -l "${ANDROID_HOME:-/nonexistent}/platform-tools" 2>&1 || true
  echo "== /tmp/emulator.log (tail) =="
  tail -n 60 /tmp/emulator.log 2>&1 || true
  echo "== logcat (tail) =="
  if command -v "$ADB" >/dev/null 2>&1; then "$ADB" logcat -d -t 100 2>&1 || true; fi
  exit 1
}

[ -x "$ADB" ] || boot_fail "adb not found at $ADB"

avd=$(basename "$(ls -d "$HOME"/.android/avd/*.avd 2>/dev/null | head -1)" .avd)
if [ -z "$avd" ] || [ ! -d "$HOME/.android/avd/$avd.avd" ]; then
  boot_fail "no AVD found under ~/.android/avd; the AVD cache step must run first"
fi
echo "booting AVD: $avd"

EMULATOR_BIN="$ANDROID_HOME/emulator/emulator"
[ -x "$EMULATOR_BIN" ] || boot_fail "emulator binary not found at $EMULATOR_BIN"
"$EMULATOR_BIN" -avd "$avd" ${EMU_OPTS:--no-window -gpu swiftshader_indirect -noaudio -no-boot-anim -camera-back none} >/tmp/emulator.log 2>&1 &

"$ADB" wait-for-device
i=0
until [ "$("$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do
  i=$((i + 1))
  if [ "$i" -ge 180 ]; then
    boot_fail "emulator did not report sys.boot_completed within 360s"
  fi
  sleep 2
done
echo "boot completed after ~$((i * 2))s"

# The input service lags boot_completed; this is the wait the action never gave us.
i=0
until "$ADB" shell service check input 2>/dev/null | grep -q found; do
  i=$((i + 1))
  if [ "$i" -ge 120 ]; then
    boot_fail "input service never reported 'found'"
  fi
  sleep 1
done
echo "input service up after ${i}s"
"$ADB" shell input keyevent 82 || true
