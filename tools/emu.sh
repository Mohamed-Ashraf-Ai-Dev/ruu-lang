#!/bin/bash
# Runs the two demo APKs in the emulator and captures screenshots.
#
# Called from the emulator workflows as a single line (`bash tools/emu.sh`) because
# reactivecircus/android-emulator-runner feeds each line of its `script:` input to a separate
# `sh -c`, so a multi-line loop dies with "Syntax error: end of file unexpected".
#
# Each stage is started by an intent extra, not by a tap: `am start ... --es ruu_mode program`
# (or surface, or library). The wrapper's gate buttons sit at the bottom of a full-screen report
# whose height follows the last run's log, so tapping by y coordinate is a guess about that
# height - a run that tapped the report's text instead of "3. Run the program" photographed an
# unchanged menu three times and said nothing. The tap path is kept only as a fallback for an
# APK that predates the extra, and the log says when it was used.
#
# Everything this produces is emulator-confirmed, never device-confirmed.

set -uo pipefail

# adb and the emulator are not on PATH in a plain run step; point at the SDK explicitly.
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
export PATH="${ANDROID_HOME:-/usr/local/lib/android/sdk}/platform-tools:${ANDROID_HOME:-/usr/local/lib/android/sdk}/emulator:$PATH"

# Teardown: never leave the emulator holding the step open after the script exits.
emu_cleanup() {
  adb emu kill 2>/dev/null || true
  local i
  i=0
  while [ "$i" -lt 30 ]; do
    adb devices 2>/dev/null | grep -q "emulator-" || return 0
    i=$((i + 1))
    sleep 1
  done
  return 0
}
trap emu_cleanup EXIT

SHOTS=${SHOTS_DIR:-shots}
mkdir -p "$SHOTS"
FAILED=0

# The input service is not registered the instant the emulator reports itself booted, and every
# `adb shell input ...` in that window dies with ServiceNotFoundException (a run was lost to it
# before a single screenshot was taken). Wait for the service, then retry each input call.
wait_for_input() {
  local i
  i=0
  while [ "$i" -lt 90 ]; do
    if adb shell service check input 2>/dev/null | grep -q found; then
      echo "input service up after ${i}s" | tee -a "$SHOTS/taps.txt"
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  echo "::warning::the input service never reported 'found'; input events may fail"
  return 1
}

# input_cmd <args...> : one retried `adb shell input`, so a boot race cannot kill a run.
input_cmd() {
  local try out
  try=0
  while [ "$try" -lt 5 ]; do
    out=$(adb shell input "$@" 2>&1)
    case "$out" in
      *ServiceNotFoundException*|*"Can't find service"*)
        try=$((try + 1))
        sleep 2
        continue
        ;;
    esac
    return 0
  done
  echo "::warning::adb shell input $* failed: $out" | tee -a "$SHOTS/taps.txt"
  return 1
}

# Try to put the emulator on a phone-sized screen so the captures are comparable with device
# captures. Report what actually took effect rather than what was asked for.
adb shell wm size 1080x2400 >/dev/null 2>&1 || true
adb shell wm density 440 >/dev/null 2>&1 || true
sleep 3

wait_for_input
input_cmd keyevent 82 || true

{
  echo "abilist: $(adb shell getprop ro.product.cpu.abilist | tr -d '\r')"
  echo "sdk: $(adb shell getprop ro.build.version.sdk | tr -d '\r')"
  echo "model: $(adb shell getprop ro.product.model | tr -d '\r')"
  echo "wm size: $(adb shell wm size | tr -d '\r')"
  echo "wm density: $(adb shell wm density | tr -d '\r')"
} | tee "$SHOTS/abilist.txt"

# Install strictly. A cached AVD can still hold a build signed with an older debug key, and
# `adb install -r` then fails with INSTALL_FAILED_UPDATE_INCOMPATIBLE while the old app keeps
# running - which is how a run once reported screenshots of a previous build. So: uninstall
# first, and treat anything but "Success" as a hard failure.
install_strict() {
  local f=$1
  local pkg=$2
  echo "== install $f" | tee -a "$SHOTS/install.txt"
  adb uninstall "$pkg" >/dev/null 2>&1 || true
  local out=$(adb install -r -t "$f" 2>&1)
  echo "$out" | tee -a "$SHOTS/install.txt"
  case "$out" in
    *Success*) ;;
    *) echo "::error::install of $f failed: $out"; exit 1 ;;
  esac
}

install_strict "$(ls out/*kitdemo*.apk | head -1)" dev.ruu.kitdemo
install_strict "$(ls out/*gpu2*.apk | head -1)" dev.ruu.gpu2

# What is actually installed, as opposed to what we think we installed.
{
  for pkg in dev.ruu.kitdemo dev.ruu.gpu2; do
    echo "== dumpsys $pkg"
    adb shell dumpsys package "$pkg" 2>/dev/null | grep -E "versionName|versionCode|lastUpdateTime|firstInstallTime" | head -4
  done
} | tee -a "$SHOTS/install.txt"

# wait_for_log <package> <extended-regex> <max-seconds> : poll the ruu logcat tag until the
# program says it got somewhere. A demo that does seconds of CPU work before its first present
# needs tens of seconds on an emulator, and a fixed sleep either wastes minutes or photographs a
# black screen. This waits for the program's own words instead of guessing.
wait_for_log() {
  local pkg pat max i
  pkg=$1
  pat=$2
  max=$3
  i=0
  while [ "$i" -lt "$max" ]; do
    if adb logcat -d -s ruu:I 2>/dev/null | grep -qE "$pat"; then
      echo "logcat marker /$pat/ for $pkg after ${i}s" | tee -a "$SHOTS/taps.txt"
      return 0
    fi
    sleep 2
    i=$((i + 2))
  done
  # The app writes its steps to files/crashlog.txt as well as to logcat; accept either, so a
  # build that cannot reach logcat still proves the stage started.
  local i2=0
  while [ "$i2" -lt "$max" ]; do
    if adb shell run-as "$pkg" sh -c 'cat files/crashlog.txt' 2>/dev/null | grep -Eq "$pat"; then
      echo "app log marker /$pat/ for $pkg after ${i2}s (file)" | tee -a "$SHOTS/taps.txt"
      return 0
    fi
    i2=$((i2 + 1))
    sleep 1
  done
  echo "::warning::no logcat or app-log marker /$pat/ for $pkg within ${max}s" | tee -a "$SHOTS/taps.txt"
  return 1
}

# tap_label <label> : tap the centre of the UI node whose text contains <label>.
# Uses a uiautomator dump so it follows the real layout at whatever resolution is in effect;
# falls back to a proportional tap near the bottom of the screen.
tap_label() {
  local label=$1
  adb shell service check input >/dev/null 2>&1 || wait_for_input
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  if adb shell cat /sdcard/ui.xml > "$SHOTS/ui.xml" 2>/dev/null &&
     tr '>' '\n' < "$SHOTS/ui.xml" | grep -Fq "$label"; then
    local b=$(tr '>' '\n' < "$SHOTS/ui.xml" | grep -F "$label" |
        sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p' | head -1)
    if [ -n "$b" ]; then
      set -- $b
      echo "tap '$label' at $(( ($1 + $3) / 2 )),$(( ($2 + $4) / 2 ))" | tee -a "$SHOTS/taps.txt"
      input_cmd tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
      return 0
    fi
  fi
  # Fallback: the buttons sit in the lower third; "3. Run the program" is the last one.
  size=$(adb shell wm size | tr -d '\r' | sed -n 's/.*: \([0-9]*\)x\([0-9]*\).*/\1 \2/p')
  set -- $size
  echo "tap '$label' by proportion (uiautomator dump unavailable)" | tee -a "$SHOTS/taps.txt"
  input_cmd tap $(( $1 / 2 )) $(( $2 * 95 / 100 ))
}

# dump_state <package> <tag> : everything needed to see why a launch did not reach the program.
# A warning is not enough: three runs went green with a menu screenshot and no scene at all.
dump_state() {
  local pkg=$1
  local tag=$2
  {
    echo "== am start output"
    cat "$SHOTS/launch.txt" 2>/dev/null | tail -20
    echo "== activities"
    adb shell dumpsys activity activities 2>&1 | grep -m 20 -E "mResumedActivity|topResumedActivity|$pkg" || true
    echo "== pidof $pkg"
    adb shell pidof "$pkg" 2>&1 | tr -d '\r'
    echo "== crash and main log"
    adb logcat -d -b crash,main -v brief 2>&1 | tail -200
    echo "== the app's own files"
    adb shell run-as "$pkg" sh -c 'ls -l files; echo "-- steps.txt"; cat files/steps.txt; echo "-- autorun.txt"; cat files/autorun.txt' 2>&1
  } > "$SHOTS/$tag-dump.txt" 2>&1 || true
  echo "diagnostics: $SHOTS/$tag-dump.txt" | tee -a "$SHOTS/taps.txt"
}

# shoot <package> <png> <seconds-to-draw>
shoot() {
  local pkg=$1
  local png=$2
  local wait_s=$3
  adb exec-out screencap -p > "$SHOTS/$png" || true
  adb logcat -d > "$SHOTS/logcat-$pkg-$png.txt" 2>&1 || true
  # The runtime prints its own breadcrumbs under the "ruu" tag, which survives even when the
  # app-private files cannot be pulled.
  adb logcat -d -s ruu:I > "$SHOTS/ruu-$pkg-$png.txt" 2>&1 || true
  # Everything the app wrote into its private directory, listed first so an empty pull is
  # visibly empty rather than silently missing.
  {
    echo "pid: $(adb shell pidof "$pkg" 2>&1 | tr -d '\r')"
    adb shell run-as "$pkg" sh -c 'ls -l files; for f in files/*; do echo "== $f"; cat "$f"; echo; done' 2>&1
  } > "$SHOTS/$pkg-$png-files.txt" 2>&1 || true
  sleep "$wait_s"
}

# launch <package> [mode] : fresh launch. With a mode, the wrapper starts that stage at once
# (library | surface | program); without one it stops at the report gate as before.
launch() {
  local pkg=$1
  local mode=${2:-}
  adb logcat -c >/dev/null 2>&1 || true
  # Home first, so the app gets onStop and clears its running marker: a force-stop straight
  # from the foreground leaves the marker set and the next launch reports a run that did not
  # finish, which is exactly what a deliberate stop is not.
  adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
  sleep 1
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  sleep 1
  if [ -n "$mode" ]; then
    # Two independent paths to the same place, because one of them failed silently once: the
    # intent extra, and a file the app reads at launch (written through run-as, which works for a
    # debuggable APK). If either arrives, the stage starts; steps.txt records which.
    adb shell run-as "$pkg" sh -c "echo $mode > files/autorun.txt" >/dev/null 2>&1 || \
      echo "::warning::could not write files/autorun.txt for $pkg (not debuggable?)" | tee -a "$SHOTS/taps.txt"
    adb shell am start -n "$pkg/dev.ruu.app0.MainActivity" --es ruu_mode "$mode" 2>&1 | tee -a "$SHOTS/launch.txt"
  else
    adb shell run-as "$pkg" sh -c "rm -f files/autorun.txt" >/dev/null 2>&1 || true
    adb shell am start -n "$pkg/dev.ruu.app0.MainActivity" 2>&1 | tee -a "$SHOTS/launch.txt"
  fi
  sleep 5
}

# run_app <package> <prefix> <seconds-to-draw>
run_app() {
  local pkg=$1
  local pre=$2
  local wait_s=$3
  for n in 1 2 3; do
    local mode
    case $n in
      1) mode=library ;;
      2) mode=surface ;;
      3) mode=program ;;
    esac
    launch "$pkg" "$mode"
    shoot "$pkg" "$pre-$n-menu.png" 0
    # The stage is already running: the extra chose it at launch. Only if the app never says so
    # does this fall back to a tap, and the log then says the extra was ignored.
    if wait_for_log "$pkg" "autorun $mode" 20; then
      echo "stage $mode started by the launch extra or files/autorun.txt" | tee -a "$SHOTS/taps.txt"
    else
      echo "::error::the app never reported 'autorun $mode': the launch extra (--es ruu_mode $mode) was ignored and the stage did not start" | tee -a "$SHOTS/taps.txt"
      dump_state "$pkg" "$pre-$n"
      case $n in
        1) tap_label "Load the library only" ;;
        2) tap_label "Create the surface only" ;;
        3) tap_label "Run the program" ;;
      esac
      if ! wait_for_log "$pkg" "autorun $mode" 5; then
        echo "::error::the tap fallback did not start the stage either; failing this run" | tee -a "$SHOTS/taps.txt"
        FAILED=1
        return 1
      fi
    fi
    if [ "$n" = "3" ]; then
      # "Run the program" is the only step that does real work. Wait for the app to report a
      # finished frame before photographing it; the cap is generous because a software-GL
      # emulator is far slower than the host for the same CPU loops.
      wait_for_log "$pkg" "gfx swap #1|mark frame 1|stage font-failed" "$wait_s"
    else
      sleep 3
    fi
    shoot "$pkg" "$pre-$n-tapped.png" 0
    if [ "$n" = "3" ]; then
      # A second look later: a demo that draws once and then presents a black frame looks
      # identical to a demo that never drew if you only ever take one picture.
      sleep 15
      shoot "$pkg" "$pre-3-late.png" 0
    fi
    adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
    sleep 1
    adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  done
  # The two names the earlier runs uploaded, so downstream readers keep working.
  cp -f "$SHOTS/$pre-3-tapped.png" "$SHOTS/$pre-final.png" 2>/dev/null || true
}

# menu_pass <package> <prefix> : prove the report gate itself shows all three buttons.
# The autorun path bypasses the gate, so a run that only ever launches with --es ruu_mode never
# photographs the menu. The v47 layout put "3. Run the program" at bounds [0,0][0,0]: the gate
# looked fine in a screenshot and every tap at the button's centre landed on (0,0). So this pass
# launches with no extra, dumps the view tree, and asserts each button is present by text AND
# has real bounds. A missing button or a zero-size box fails the run.
node_bounds() {
  local label=$1
  local xml=$2
  # The button text carries a number ("1. Load the library only"), so match the label as a
  # substring of the node's text, then take that node's bounds.
  grep -o "text=\"[^\"]*$label[^\"]*\"[^>]*bounds=\"[^\"]*\"" "$xml" 2>/dev/null | grep -o 'bounds="[^"]*"' | head -1
}

menu_pass() {
  local pkg=$1
  local pre=$2
  local xml="$SHOTS/$pre-menu-dump.xml"
  local missing=0
  launch "$pkg"
  sleep 4
  adb shell uiautomator dump "/sdcard/$pre-menu.xml" >/dev/null 2>&1 || \
    echo "::warning::uiautomator dump returned non-zero for $pkg" | tee -a "$SHOTS/taps.txt"
  adb pull "/sdcard/$pre-menu.xml" "$xml" >/dev/null 2>&1 || \
    adb shell cat "/sdcard/$pre-menu.xml" > "$xml" 2>/dev/null || true
  shoot "$pkg" "$pre-menu.png" 0
  echo "menu: dumped $xml ($(stat -c %s "$xml" 2>/dev/null || echo 0) bytes)" | tee -a "$SHOTS/taps.txt"
  for label in "Load the library only" "Create the surface only" "Run the program"; do
    local b
    b=$(node_bounds "$label" "$xml")
    if [ -z "$b" ]; then
      echo "::error::MENU ASSERTION FAILED: the report gate for $pkg has no button labelled \"$label\" (dump: $xml); the menu does not show all three buttons" | tee -a "$SHOTS/taps.txt"
      missing=1
    elif [ "$b" = 'bounds="[0,0][0,0]"' ]; then
      echo "::error::MENU ASSERTION FAILED: \"$label\" in $pkg is laid out at $b, so it is outside the window and cannot be tapped" | tee -a "$SHOTS/taps.txt"
      missing=1
    else
      echo "menu: \"$label\" at $b" | tee -a "$SHOTS/taps.txt"
    fi
  done
  if ! grep -q "package=\"$pkg\"" "$xml" 2>/dev/null; then
    echo "::error::MENU ASSERTION FAILED: the dump for $pkg contains no node from that package, so the gate was not on screen" | tee -a "$SHOTS/taps.txt"
    missing=1
  fi
  if [ "$missing" != "0" ]; then
    dump_state "$pkg" "$pre-menu"
    FAILED=1
    return 1
  fi
  echo "menu: $pkg shows all three buttons with real bounds" | tee -a "$SHOTS/taps.txt"
  adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
  sleep 1
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  return 0
}

run_app dev.ruu.kitdemo kit 90
run_app dev.ruu.gpu2 gpu 90
menu_pass dev.ruu.kitdemo kit
menu_pass dev.ruu.gpu2 gpu

cp -f "$SHOTS/kit-3-tapped.png" "$SHOTS/kit.png" 2>/dev/null || true
cp -f "$SHOTS/gpu-3-tapped.png" "$SHOTS/gpu.png" 2>/dev/null || true

ls -l "$SHOTS"
# A missing or tiny screenshot means the app never drew: say so loudly, but do not fail the
# step, because the artifact is still worth having.
for p in kit gpu; do
  sz=$(stat -c %s "$SHOTS/$p.png" 2>/dev/null || echo 0)
  echo "$p.png: $sz bytes"
  if [ "$sz" -lt 10000 ]; then
    echo "::error::$p.png is empty or missing ($sz bytes): the app did not draw" | tee -a "$SHOTS/taps.txt"
    FAILED=1
  fi
done
if [ "$FAILED" != "0" ]; then
  echo "::error::the emulator run did not show the scene; see $SHOTS/*-dump.txt" | tee -a "$SHOTS/taps.txt"
  exit 1
fi
