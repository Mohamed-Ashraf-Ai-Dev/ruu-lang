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

# REUSE A DEVICE THAT IS ALREADY UP, AND SAY SO, INSTEAD OF LAUNCHING A SECOND EMULATOR ON THE SAME AVD.
# On run 48970272632 the emulator this script launched died at once with "Running multiple emulators with
# the same AVD is an experimental feature" while a device left over from the previous step was still online
# and already booted. Every wait below passed without ever entering its body, so the liveness check inside
# those bodies never ran, and the step installed and started a probe on a device it did not own; the first
# smaps read of that device then came back empty and the step reported it as "no floor". A device that
# answers all three of these is a device this step can use, and reusing it is what the old code did by
# accident - the difference is that now it is said out loud and the phantom launch is not attempted.
device_is_up() {
  [ "$(TO 10 "$ADB" get-state 2>/dev/null | tr -d '\r')" = "device" ] || return 1
  [ "$(TO 10 "$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] || return 1
  TO 20 "$ADB" shell pm path android 2>/dev/null | tr -d '\r' | grep -q '^package:' || return 1
  return 0
}
if device_is_up; then
  echo "reusing the device already online: $(TO 10 "$ADB" devices | tr -d '\r' | sed -n '2p')"
  exit 0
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

# One boot attempt: start the emulator, wait for adbd, the boot flag, the input service and then
# for the system server to actually answer. Returns 0 when the device is usable, 1 when this
# attempt did not get there (the caller decides whether to try again).
boot_once() {
  local i

  # Wait for adbd to answer, bounded: `adb wait-for-device` has no timeout and would hang the
  # step until the job timeout if the emulator died on its flags.
  i=0
  until [ "$(TO 10 "$ADB" get-state 2>/dev/null | tr -d '\r')" = "device" ]; do
    i=$((i + 1))
    if ! kill -0 "$EMU_PID" 2>/dev/null; then
      echo "::warning::emulator process exited during boot"
      return 1
    fi
    if [ "$i" -ge 60 ]; then
      echo "::warning::adb device did not come online within 120s"
      return 1
    fi
    sleep 2
  done
  echo "adb device online after ~$((i * 2))s"

  i=0
  until [ "$(TO 10 "$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do
    i=$((i + 1))
    if ! kill -0 "$EMU_PID" 2>/dev/null; then
      echo "::warning::emulator process exited while waiting for sys.boot_completed"
      return 1
    fi
    if [ "$i" -ge 180 ]; then
      echo "::warning::emulator did not report sys.boot_completed within 360s"
      return 1
    fi
    sleep 2
  done
  echo "boot completed after ~$((i * 2))s"

  # The input service lags boot_completed; this is the wait the action never gave us.
  i=0
  until _pf=$(TO 10 "$ADB" shell service check input 2>/dev/null  || true); grep -q found <<<"$_pf"; do
    i=$((i + 1))
    if ! kill -0 "$EMU_PID" 2>/dev/null; then
      echo "::warning::emulator process exited while waiting for the input service"
      return 1
    fi
    if [ "$i" -ge 120 ]; then
      echo "::warning::input service never reported 'found' within 120s"
      return 1
    fi
    sleep 1
  done
  echo "input service up after ${i}s"

  # A registered service is not a live server. On run 24 a restored snapshot reported
  # sys.boot_completed=1 in about 0s and input "found", and the run then died 2m35s in with
  # DeadSystemException on injectInputEvent and "cmd: Can't find service: package" at install -
  # before either APK was installed. So the last two waits ask the package manager to do real
  # work: the service is registered AND system_server answers through it.
  i=0
  until _pf=$(TO 10 "$ADB" shell service check package 2>/dev/null  || true); grep -q found <<<"$_pf"; do
    i=$((i + 1))
    if ! kill -0 "$EMU_PID" 2>/dev/null; then
      echo "::warning::emulator process exited while waiting for the package service"
      return 1
    fi
    if [ "$i" -ge 120 ]; then
      echo "::warning::package service never reported 'found' within 120s"
      return 1
    fi
    sleep 1
  done
  echo "package service up after ${i}s"

  i=0
  until _pf=$(TO 15 "$ADB" shell pm path android 2>/dev/null  || true); grep -q '^package:' <<<"$_pf"; do
    i=$((i + 1))
    if ! kill -0 "$EMU_PID" 2>/dev/null; then
      echo "::warning::emulator process exited while waiting for the package manager to answer"
      return 1
    fi
    if [ "$i" -ge 120 ]; then
      echo "::warning::pm path android never answered within 120s"
      return 1
    fi
    sleep 1
  done
  echo "package manager answered after ${i}s"

  TO 20 "$ADB" logcat -d >/tmp/logcat-boot.txt 2>&1 || true
  if grep -qE 'DeadSystemException|Can.t find service' /tmp/logcat-boot.txt 2>/dev/null; then
    echo "::warning::logcat already shows DeadSystemException or a missing service"
    return 1
  fi
  return 0
}

attempt=1
while :; do
  echo "boot attempt ${attempt}"
  boot_once && break
  # A restored snapshot can satisfy the cheap checks while system_server is still coming up, and
  # the emulator log names that case. One more boot is cheap; a run that dies at install is not.
  if [ "$attempt" -ge 2 ]; then
    boot_fail "the system server never became usable after 2 boot attempts"
  fi
  if grep -qE 'DeadSystemException|Can.t find service' /tmp/emulator.log /tmp/logcat-boot.txt 2>/dev/null; then
    echo "::warning::dead system server seen; booting again from scratch"
  else
    echo "::warning::boot attempt ${attempt} failed without a dead-system-server marker; retrying once anyway"
  fi
  attempt=$((attempt + 1))
  if [ -n "$EMU_PID" ]; then kill "$EMU_PID" 2>/dev/null || true; fi
  sleep 5
  : >/tmp/logcat-boot.txt
  "$EMULATOR_BIN" -avd "$avd" ${EMU_OPTS:--no-window -gpu swiftshader_indirect -noaudio -no-boot-anim -camera-back none} >/tmp/emulator.log 2>&1 </dev/null &
  EMU_PID=$!
  disown
done

# A BOOT THIS SCRIPT DID NOT PERFORM IS NOT A BOOT IT CAN TRUST, and this names that case rather than
# letting a step measure on a device that can vanish under it: the waits above cannot see it, because a
# device that is already booted satisfies every one of them before its body - and the liveness check that
# would have caught it - ever runs.
if [ -z "$EMU_PID" ] || ! kill -0 "$EMU_PID" 2>/dev/null; then
  echo "::warning::the device that answered was NOT started by this script: its own emulator process is not running. The emulator log ends with:"
  tail -n 3 /tmp/emulator.log 2>/dev/null || true
fi

TO 10 "$ADB" shell input keyevent 82 || true
