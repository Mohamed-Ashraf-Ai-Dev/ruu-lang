#!/bin/bash
# Boots the AVD ourselves and waits for a usable system.
#
# reactivecircus/android-emulator-runner runs its own `adb shell input keyevent 82` after
# boot, BEFORE its `script:` input, and that call dies with ServiceNotFoundException whenever
# the input service lags the boot broadcast. The failure is inside the action, so nothing in
# the workflow can retry it. Booting the AVD directly removes that dependency: we install the
# emulator bits ourselves, wait for the device, the boot flag and the input service each with
# its own cap, and the keyevent is a best-effort line we control.
#
# Expects the AVD to exist already (cache restore or an explicit avdmanager create).
# EMU_OPTS overrides the emulator flags, EMU_SYSIMG the system image package, per workflow.

set -uo pipefail

# The action used to put the SDK tools on PATH; a plain run step has neither adb nor the
# emulator on it. ANDROID_HOME is the standard on the hosted runners, ANDROID_SDK_ROOT the
# older name - resolve everything explicitly instead of trusting the export.
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
ADB="$ANDROID_HOME/platform-tools/adb"
EMU_PID=""

# adb with a hard cap: `adb logcat -d` and friends block on "- waiting for device -" forever
# when no device is online, which turned a 1-second failure into a 30-minute stall once.
TO() {
  if command -v timeout >/dev/null 2>&1; then timeout "$@"
  elif command -v gtimeout >/dev/null 2>&1; then gtimeout "$@"
  else local _t="$1"; shift; "$@"
  fi
}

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
  if [ -x "$ADB" ]; then TO 10 "$ADB" logcat -d -t 100 2>&1 || true; fi
  if [ -n "$EMU_PID" ]; then kill "$EMU_PID" 2>/dev/null || true; fi
  exit 1
}

# The hosted runner image ships platform-tools at most; the action used to download the
# emulator package and the system image. sdkmanager skips what is already installed.
SDKMGR="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
[ -x "$SDKMGR" ] || SDKMGR="$(ls -d "$ANDROID_HOME"/cmdline-tools/*/bin/sdkmanager 2>/dev/null | head -1)"
SYSIMG="${EMU_SYSIMG:-system-images;android-30;google_apis;x86_64}"
if [ -n "$SDKMGR" ] && [ -x "$SDKMGR" ]; then
  yes | "$SDKMGR" --licenses >/dev/null 2>&1 || true
  "$SDKMGR" "platform-tools" "emulator" "$SYSIMG" >/tmp/sdkmanager.log 2>&1 \
    || boot_fail "sdkmanager failed to install emulator packages (see /tmp/sdkmanager.log)"
else
  boot_fail "sdkmanager not found under $ANDROID_HOME/cmdline-tools"
fi

if [ ! -x "$ADB" ]; then
  boot_fail "adb not found at $ADB"
fi

avd=$(basename "$(ls -d "$HOME"/.android/avd/*.avd 2>/dev/null | head -1)" .avd)
if [ -z "$avd" ] || [ ! -d "$HOME/.android/avd/$avd.avd" ]; then
  boot_fail "no AVD found under ~/.android/avd; the AVD cache step must run first"
fi
echo "booting AVD: $avd"

EMULATOR_BIN="$ANDROID_HOME/emulator/emulator"
[ -x "$EMULATOR_BIN" ] || boot_fail "emulator binary not found at $EMULATOR_BIN"
# </dev/null and disown so the step never stays open on this process's pipes.
"$EMULATOR_BIN" -avd "$avd" ${EMU_OPTS:--no-window -gpu swiftshader_indirect -noaudio -no-boot-anim -camera-back none} >/tmp/emulator.log 2>&1 </dev/null &
EMU_PID=$!
disown

# Wait for adbd to answer, bounded: `adb wait-for-device` has no timeout and would hang the
# step until the job timeout if the emulator died on its flags.
i=0
until [ "$(TO 10 "$ADB" get-state 2>/dev/null | tr -d '\r')" = "device" ]; do
  i=$((i + 1))
  if ! kill -0 "$EMU_PID" 2>/dev/null; then
    boot_fail "emulator process exited during boot"
  fi
  if [ "$i" -ge 60 ]; then
    boot_fail "adb device did not come online within 120s"
  fi
  sleep 2
done
echo "adb device online after ~$((i * 2))s"

i=0
until [ "$(TO 10 "$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do
  i=$((i + 1))
  if ! kill -0 "$EMU_PID" 2>/dev/null; then
    boot_fail "emulator process exited while waiting for sys.boot_completed"
  fi
  if [ "$i" -ge 180 ]; then
    boot_fail "emulator did not report sys.boot_completed within 360s"
  fi
  sleep 2
done
echo "boot completed after ~$((i * 2))s"

# The input service lags boot_completed; this is the wait the action never gave us.
i=0
until TO 10 "$ADB" shell service check input 2>/dev/null | grep -q found; do
  i=$((i + 1))
  if ! kill -0 "$EMU_PID" 2>/dev/null; then
    boot_fail "emulator process exited while waiting for the input service"
  fi
  if [ "$i" -ge 120 ]; then
    boot_fail "input service never reported 'found' within 120s"
  fi
  sleep 1
done
echo "input service up after ${i}s"
TO 10 "$ADB" shell input keyevent 82 || true
