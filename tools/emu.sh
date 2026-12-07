#!/bin/bash
# Runs the demo APKs in the emulator and captures screenshots. The kit and gpu demos are the
# gated harness; examples/android-image and examples/android-sound are plain apps from the release
# claim, run here so "it works on Android" rests on a run rather than on a host test.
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

# WHICH APK A STAGE RUNS. The package is the name the stage installs and launches, so the file is
# the one the build wrote for that package. Nothing here matches a fragment of a file name: a
# fragment is a copy of a name, and a copy drifts. ccabdbcb renamed dev.ruu.img0 to dev.ruu.image
# in the workflow and left `out/*img0*.apk` in this file, so the image stage printed "no
# android-image APK in out/: the image stage did not run" on run 47708670767 - a run that had just
# built out/dev.ruu.image-debug.apk and passed the ABI gate on it. The stage had run; the copy of
# the name had not.
apk_package() {                    # apk_package <file> -> the package its manifest declares
  local aapt
  for aapt in "${ANDROID_HOME:-/usr/local/lib/android/sdk}"/build-tools/*/aapt2; do
    [ -x "$aapt" ] || continue
    "$aapt" dump badging "$1" 2>/dev/null | sed -n "s/^package: name='\([^']*\)'.*/\1/p" | head -1
    return 0
  done
  return 0
}

apk_for() {                        # apk_for <package> -> path, or nothing
  local pkg=$1 apk a
  for apk in "out/$pkg-debug.apk" "out/$pkg.apk" out/"$pkg"-*.apk; do
    [ -f "$apk" ] && { printf '%s\n' "$apk"; return 0; }
  done
  # The build may name the file something this file cannot predict. Ask the APKs which package
  # they carry instead of trusting their names.
  for a in out/*.apk; do
    [ -f "$a" ] || continue
    if [ "$(apk_package "$a")" = "$pkg" ]; then printf '%s\n' "$a"; return 0; fi
  done
  return 1
}

apk_or_fail() {                    # apk_or_fail <stage> <package> -> path, or 1 having said why
  local apk
  if apk=$(apk_for "$2") && [ -n "$apk" ]; then printf '%s\n' "$apk"; return 0; fi
  echo "::error::no APK for the $1 stage (package $2) in out/: nothing there carries that package under any name" | tee -a "$SHOTS/taps.txt"
  # What it saw, so the message cannot be false the way "the image stage did not run" was.
  { echo "out/ holds:"; ls -l out 2>/dev/null | sed 's/^/  /'; } | tee -a "$SHOTS/taps.txt"
  FAILED=1
  return 1
}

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
  # Identity of what actually landed, for every package, not only the first two: a stage that
  # tests a stale or wrong build reads as an app bug otherwise.
  shasum -a 256 "$f" | tee -a "$SHOTS/install.txt"
  adb shell dumpsys package "$pkg" 2>/dev/null | grep -E "versionCode|versionName|lastUpdateTime" | head -3 | tee -a "$SHOTS/install.txt"
}

APK_KIT=$(apk_or_fail kit dev.ruu.kitdemo) || APK_KIT=
[ -n "$APK_KIT" ] && install_strict "$APK_KIT" dev.ruu.kitdemo
APK_GPU=$(apk_or_fail gpu dev.ruu.gpu2) || APK_GPU=
[ -n "$APK_GPU" ] && install_strict "$APK_GPU" dev.ruu.gpu2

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
    if adb shell "run-as $pkg sh -c 'cat files/crashlog.txt'" 2>/dev/null | grep -Eq "$pat"; then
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
    echo "== ruu tag, full window (low volume: no tail truncation needed)"
    adb logcat -d -s ruu:V 2>&1 | tail -100
    echo "== everything from the app's pid"
    adb logcat -d --pid="$(adb shell pidof "$pkg" 2>/dev/null | tr -d '\r')" -v brief 2>&1 | tail -100
    echo "== crash and main log"
    adb logcat -d -b crash,main -v brief 2>&1 | tail -200
    echo "== the app's own files"
    adb shell "run-as $pkg sh -c 'ls -l files; echo \"-- steps.txt\"; cat files/steps.txt; echo \"-- autorun.txt\"; cat files/autorun.txt'" 2>&1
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
    adb shell "run-as $pkg sh -c 'ls -l files; for f in files/*; do echo \"== \$f\"; cat \"\$f\"; echo; done'" 2>&1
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
    adb shell "run-as $pkg sh -c 'echo $mode > files/autorun.txt'" >/dev/null 2>&1 || \
      echo "::warning::could not write files/autorun.txt for $pkg (not debuggable?)" | tee -a "$SHOTS/taps.txt"
    adb shell am start -n "$pkg/dev.ruu.app0.MainActivity" --es ruu_mode "$mode" 2>&1 | tee -a "$SHOTS/launch.txt"
  else
    adb shell "run-as $pkg sh -c 'rm -f files/autorun.txt'" >/dev/null 2>&1 || true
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

run_app dev.ruu.kitdemo kit 90
run_app dev.ruu.gpu2 gpu 90

# IMAGE AND SOUND, ON THE DEVICE. Both are plain apps: built without --report-gate they open
# straight into their program, so there is no menu to check and no stage to start with an extra.
#
# What this adds over tests/android_image.test.js, which renders the same draw code on the host and
# checks the transparent corner against the checkerboard pixel by pixel, is that the APK builds,
# installs, runs and presents a frame on Android - and, for sound, that a player really reaches a
# started state on the device. Everything here is emulator-confirmed, never device-confirmed: this
# is x86_64 under ARM translation, and the emulator runs with -noaudio, so the sound stage proves
# start() was reached and nothing about what came out of a speaker.

image_stage() {
  local apk
  apk=$(apk_or_fail image dev.ruu.image) || return 1
  install_strict "$apk" dev.ruu.image
  launch dev.ruu.image
  # The program prints its decode status and the canvas checksum, and print reaches logcat on a
  # phone. A decode failure still draws a frame - a 1x1 placeholder over the checkerboard - so the
  # picture alone cannot tell the discs from the placeholder. The status line can.
  if wait_for_log dev.ruu.image "status: decoded 48x48" 180; then
    adb logcat -d -s ruu:I 2>/dev/null | grep -E 'status:|checksum:' | tail -5 | tee -a "$SHOTS/taps.txt"
  else
    echo "::error::android-image never reported a decoded 48x48 sprite: the frame shows the placeholder, not the discs" | tee -a "$SHOTS/taps.txt"
    dump_state dev.ruu.image image-fail
    FAILED=1
  fi
  sleep 3
  shoot dev.ruu.image image.png 0
  adb shell am force-stop dev.ruu.image >/dev/null 2>&1 || true
}

sound_stage() {
  local apk dumps
  apk=$(apk_or_fail sound dev.ruu.snd0) || return 1
  install_strict "$apk" dev.ruu.snd0
  dumps="$SHOTS/sound-media.txt"
  launch dev.ruu.snd0
  # The loop is five seconds long and the app prints the instant it starts, so the media state is
  # sampled as soon as that line appears. A later sample would catch a stopped player and prove
  # nothing about start().
  if wait_for_log dev.ruu.snd0 "sound: loop playing" 180; then
    {
      echo "== dumpsys media.player"
      adb shell dumpsys media.player 2>&1 | head -120
      echo "== dumpsys audio, player lines"
      adb shell dumpsys audio 2>&1 | grep -i -E 'player|piid|state' | head -80
      echo "== ruu log so far"
      adb logcat -d -s ruu:I 2>&1 | tail -30
    } > "$dumps" 2>&1 || true
    echo "sound: media state captured in $dumps" | tee -a "$SHOTS/taps.txt"
    if grep -Eqi 'state:? *(started|playing)' "$dumps"; then
      echo "sound: a player is in a started state on the device" | tee -a "$SHOTS/taps.txt"
      grep -Ei 'state:? *(started|playing)' "$dumps" | head -5 | tee -a "$SHOTS/taps.txt"
    else
      echo "::error::no player in a started state in dumpsys audio or media.player: either start() was not reached, or the dumpsys format on this image is not what this check reads. The captured text is in $dumps" | tee -a "$SHOTS/taps.txt"
      FAILED=1
    fi
  else
    echo "::error::android-sound never reported a playing loop: see the dump" | tee -a "$SHOTS/taps.txt"
    dump_state dev.ruu.snd0 sound-fail
    FAILED=1
  fi
  shoot dev.ruu.snd0 sound.png 0
  # The rest of the demo's claim: two one-shots on top of the loop, then a stop and a free.
  if wait_for_log dev.ruu.snd0 "sound: one-shot 2 playing" 90; then
    echo "sound: both one-shots reported playing" | tee -a "$SHOTS/taps.txt"
  else
    echo "::error::android-sound never reported the second one-shot: see the dump" | tee -a "$SHOTS/taps.txt"
    dump_state dev.ruu.snd0 sound-oneshot-fail
    FAILED=1
  fi
  if wait_for_log dev.ruu.snd0 "sound: loop stopped and freed" 90; then
    adb logcat -d -s ruu:I 2>/dev/null | grep -F 'sound:' | tail -10 | tee -a "$SHOTS/taps.txt"
  else
    echo "::error::android-sound never reported the loop stopped and freed" | tee -a "$SHOTS/taps.txt"
    dump_state dev.ruu.snd0 sound-stop-fail
    FAILED=1
  fi
  adb shell am force-stop dev.ruu.snd0 >/dev/null 2>&1 || true
}

image_stage
sound_stage

# SQLite round trip on the device. The Android archive is compiled freestanding against a
# hand-written bionic ABI shim, and a wrong struct stat layout there once made every fstat()
# report size zero, which sqlite answered as SQLITE_CORRUPT 11 on a real phone while the same
# program passed on the host. Only a real fstat() against bionic proves the archive, so this
# stage runs the round trip on the device and fails the run unless it prints the PASS line.
sqlite_stage() {
  local apk
  apk=$(apk_for dev.ruu.sqlite || true)
  if [ -z "$apk" ] && command -v node >/dev/null 2>&1; then
    echo "== build the sqlite demo" | tee -a "$SHOTS/taps.txt"
    node bin/ruu.js build android tests/sqlite/roundtrip.ruu --package=dev.ruu.sqlite \
      --name="Ruu SQLite" --version-code=1 --out=out >>"$SHOTS/sqlite-build.txt" 2>&1 || true
    apk=$(apk_for dev.ruu.sqlite || true)
  fi
  if [ -z "$apk" ]; then
    echo "::error::no sqlite APK in out/ and it could not be built: the device sqlite check did not run" | tee -a "$SHOTS/taps.txt"
    { echo "out/ holds:"; ls -l out 2>/dev/null | sed 's/^/  /'; } | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  install_strict "$apk" dev.ruu.sqlite
  launch dev.ruu.sqlite program
  if wait_for_log dev.ruu.sqlite "sqlite roundtrip(-abs)? PASS" 90; then
    echo "sqlite: write-then-read-back PASS on the device" | tee -a "$SHOTS/taps.txt"
    # A green run keeps its payload too: the marker alone does not say how many rows came back,
    # and the payload is what shows a wrong fstat or a short read after the fact.
    adb logcat -d -s ruu:I 2>/dev/null | grep -F 'sqlite roundtrip' | tail -20 | tee -a "$SHOTS/taps.txt"
  else
    echo "::error::sqlite round trip did not report PASS on the device" | tee -a "$SHOTS/taps.txt"
    dump_state dev.ruu.sqlite sqlite-fail
    FAILED=1
    return 1
  fi
  adb shell am force-stop dev.ruu.sqlite >/dev/null 2>&1 || true
}

sqlite_stage

# SYSTEM FONT ACCESS, ON THE DEVICE. The CJK fallback plan reads /system/fonts instead of bundling
# an 18.7 MB collection, which rests on one claim: an app uid may stat and read those files. The
# sepolicy says it may, but a doc is not a device. tools/fontprobe-run.sh is the whole check (it
# builds, installs, runs and asserts the probe), so the CI script can call the same file and there
# is one implementation; this stage only folds its verdict into this run's FAILED flag.
fontprobe_stage() {
  SHOTS="$SHOTS" bash tools/fontprobe-run.sh
  local st=$?
  if [ "$st" -ne 0 ]; then
    dump_state dev.ruu.fontprobe fontprobe-fail
    FAILED=1
  fi
  return "$st"
}

fontprobe_stage

# THE MENU, ON THE DEVICE. Autorun skips the report gate on purpose, so nothing above proves the
# three buttons are on screen: the layout once put "Run the program" at bounds [0,0][0,0] - present
# in the tree, laid out outside the window - and a source review cannot see that. This pass takes
# the only path that reaches the gate (a launch with NO extras), dumps the view hierarchy, and
# asserts every button by text and by bounds. An empty or wrong-window dump fails too, so a silent
# dump cannot pass.
menu_button() { # <xml> <label> <package>
  local xml=$1 label=$2 pkg=$3 node bounds
  # The button labels carry a number prefix ("3. Run the program"), so match the label as a
  # substring of the node's text rather than as the whole attribute.
  node=$(tr '>' '\n' < "$xml" | grep -F "text=\"" | grep -F "$label" | head -1)
  if [ -z "$node" ]; then
    echo "::error::menu: no node whose text contains \"$label\" in the dump for $pkg" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  bounds=$(printf '%s' "$node" | sed -n 's/.*bounds="\(\[[0-9,-]*\]\[[0-9,-]*\]\)".*/\1/p')
  if [ -z "$bounds" ] || [ "$bounds" = "[0,0][0,0]" ]; then
    echo "::error::menu: \"$label\" is at bounds=$bounds in $pkg: present but laid out outside the window" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  echo "menu: \"$label\" bounds=$bounds" | tee -a "$SHOTS/taps.txt"
  return 0
}

menu_stage() {
  local pkg=$1 tag=$2
  echo "== menu check $pkg" | tee -a "$SHOTS/taps.txt"
  # A normal build opens straight into the program and has no gate to check. The menu pass needs
  # an APK built with --report-gate, so say so plainly instead of reporting a missing button.
  local gapk
  gapk=$(apk_for "$pkg" || true)
  if [ -n "$gapk" ] && ! unzip -Z1 "$gapk" 2>/dev/null | grep -qx 'assets/ruu_gate'; then
    echo "::error::menu: $gapk was built without --report-gate, so it opens into the program and has no gate to check: add --report-gate to the build of $pkg" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adb shell "run-as $pkg sh -c 'rm -f files/autorun.txt'" >/dev/null 2>&1 || true
  adb shell am start -n "$pkg/dev.ruu.app0.MainActivity" 2>&1 | tee -a "$SHOTS/launch.txt"
  sleep 6
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
  local xml="$SHOTS/$tag-menu.xml"
  adb pull /sdcard/ui.xml "$xml" >/dev/null 2>&1 || true
  shoot "$pkg" "$tag-menu.png" 0
  if [ ! -s "$xml" ]; then
    echo "::error::menu: no uiautomator dump for $pkg, so the buttons cannot be checked" | tee -a "$SHOTS/taps.txt"
    dump_state "$pkg" "$tag-menu"
    FAILED=1
    return 1
  fi
  if ! grep -q "package=\"$pkg\"" "$xml"; then
    echo "::error::menu: the dump for $pkg has no node from that package (wrong window?)" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  local ok=0
  menu_button "$xml" "Load the library only" "$pkg" || ok=1
  menu_button "$xml" "Create the surface only" "$pkg" || ok=1
  menu_button "$xml" "Run the program" "$pkg" || ok=1
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  return $ok
}

menu_stage dev.ruu.kitdemo kit || true
menu_stage dev.ruu.gpu2 gpu || true

# A TAP AT A BUTTON'S EXACT CENTRE MUST START ITS STAGE. A device owner reported that every gate button
# only worked when tapped above it, a constant vertical offset. The dump gives each button's bounds; this
# taps the centre of each in turn and requires the stage to start (the wrapper writes "tap: <stage>" to
# files/crashlog.txt and logcat tag ruu). When the centre tap does not start it, taps at -40, -80, -120, -160, -200 px are tried
# and every result is printed, so the offset in pixels is in the log, and the run fails either way.
# The wrapper's own log: files/crashlog.txt through run-as, plus logcat tag ruu. Either can carry a line.
wrapper_log() { # <pkg>
  adb shell "run-as $1 sh -c 'cat files/crashlog.txt'" 2>/dev/null
  adb logcat -d -s ruu:I 2>/dev/null
}
gate_centre_tap() { # <pkg> <tag> <label> <step text>
  local pkg=$1 tag=$2 label=$3 want=$4 xml node b x1 y1 x2 y2 cx cy dy hit=""
  adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
  adb shell am start -n "$pkg/dev.ruu.app0.MainActivity" >/dev/null 2>&1
  sleep 5
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
  xml="$SHOTS/$tag-gate-tap.xml"
  adb pull /sdcard/ui.xml "$xml" >/dev/null 2>&1 || true
  node=$(tr '>' '\n' < "$xml" | grep -F 'text="' | grep -F "$label" | head -1)
  b=$(printf '%s' "$node" | sed -n 's/.*bounds="\[\([0-9-]*\),\([0-9-]*\)\]\[\([0-9-]*\),\([0-9-]*\)\]".*/\1 \2 \3 \4/p')
  if [ -z "$b" ]; then
    echo "::error::gate tap: no bounds for \"$label\" in $pkg" | tee -a "$SHOTS/taps.txt"; FAILED=1; return 1
  fi
  read -r x1 y1 x2 y2 <<EOF2
$b
EOF2
  cx=$(( (x1 + x2) / 2 )); cy=$(( (y1 + y2) / 2 ))
  for dy in 0 40 80 120 160 200; do
    adb shell am force-stop "$pkg" >/dev/null 2>&1 || true
    adb logcat -c >/dev/null 2>&1 || true
    adb shell am start -n "$pkg/dev.ruu.app0.MainActivity" >/dev/null 2>&1
    sleep 5
    adb shell input tap "$cx" "$((cy - dy))"
    sleep 3
    # The wrapper's own log is files/crashlog.txt (step() in MainActivity.java) and logcat tag "ruu";
    # steps.txt belongs to the native runtime and only exists once the program runs.
    wrapper_log "$pkg" > "$SHOTS/$tag-gate-tap-log.txt" 2>&1 || true
    if grep -qF "$want" "$SHOTS/$tag-gate-tap-log.txt"; then
      echo "gate tap: \"$label\" centre=($cx,$cy) tapped at y=$((cy - dy)) (offset $dy px above centre): stage started" | tee -a "$SHOTS/taps.txt"
      grep 'input down' "$SHOTS/$tag-gate-tap-log.txt" | tee -a "$SHOTS/taps.txt"
      hit=$dy
      break
    fi
    echo "gate tap: \"$label\" centre=($cx,$cy) tapped at y=$((cy - dy)) (offset $dy px above centre): nothing started" | tee -a "$SHOTS/taps.txt"
  done
  grep 'input down' "$SHOTS/$tag-gate-tap-log.txt" | tee -a "$SHOTS/taps.txt"
  if [ "$hit" != "0" ]; then
    { echo "== files"; adb shell "run-as $pkg sh -c 'ls -l files'" 2>&1; echo "== wrapper log tail"; tail -40 "$SHOTS/$tag-gate-tap-log.txt"; } >> "$SHOTS/taps.txt" 2>&1 || true
    echo "::error::gate tap: a tap at the exact centre of \"$label\" did not start its stage (first working offset above centre: ${hit:-none} px)" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  return 0
}
gate_tap_stage() { # <pkg> <tag>
  gate_centre_tap "$1" "$2-lib" "Load the library only" "tap: load library only" || true
  gate_centre_tap "$1" "$2-surf" "Create the surface only" "tap: surface only" || true
  gate_centre_tap "$1" "$2-run" "Run the program" "tap: run program" || true
  adb shell am force-stop "$1" >/dev/null 2>&1 || true
}
gate_tap_stage dev.ruu.kitdemo kit

# LAST, because it reboots the device: a stage that restarts the emulator must not sit in the
# middle of stages that assume a clean one. The screenshots above are taken first for that reason.
# ALARMS, ON THE DEVICE. An alarm that rings while the app is closed, a notification the system
# really posted, and a restart that re-arms what was stored: tools/alarm-run.sh is the whole check
# (it builds, installs, reboots and asserts), so one file serves this run and the CI script.
alarm_stage() {
  SHOTS="$SHOTS" bash tools/alarm-run.sh
  local st=$?
  if [ "$st" -ne 0 ]; then
    dump_state dev.ruu.alarm alarm-fail
    FAILED=1
  fi
  return "$st"
}

# STARTUP, MEASURED ON THIS RUN'S OWN APK, FOR TWO APPS, ALTERNATED INSIDE ONE BOOT.
#
# `am start -W` reports the activity manager's own timing - process start to the first frame the
# system waits for - rather than a stopwatch around adb, which would measure the harness. Cold is a
# fresh process after a force-stop; warm is a launch with the process still alive behind the home
# screen. Both are reported, because a single "startup time" that does not say which one it is
# cannot be compared to anything.
#
# The two apps are ALTERNATED rather than timed in blocks: cold A, cold B, cold A, cold B, and the
# same for warm. Timed in blocks, thermal drift and page-cache drift land on whichever app went
# second, and the difference between the apps is the same size as that drift. Alternated, drift hits
# both, and the per-round pair is the thing to read.
#
# Every number is printed next to the APK's sha256 and the device it was taken on: an x86_64 image
# under KVM with SwiftShader is not a phone, and none of these numbers may be quoted as device
# numbers. Minimum AND median are printed for each app, because on this instrument the minimum of
# three runs moves by more than the effect anyone wants to claim.
startup_pair() { # startup_pair <apkA> <pkgA> <apkB> <pkgB>
  local a_apk="$1" a_pkg="$2" b_apk="$3" b_pkg="$4"
  local rounds="${STARTUP_ROUNDS:-3}" i t
  local a_sha b_sha a_cold="" b_cold="" a_warm="" b_warm=""
  if [ ! -f "$a_apk" ] || [ ! -f "$b_apk" ]; then
    echo "::error::startup: missing APK (A=$a_apk B=$b_apk); nothing to measure" | tee -a "$SHOTS/startup.txt"
    FAILED=1
    return 1
  fi
  a_sha=$(shasum -a 256 "$a_apk" | cut -d' ' -f1)
  b_sha=$(shasum -a 256 "$b_apk" | cut -d' ' -f1)
  {
    echo "== startup, alternated inside one boot, $rounds rounds each"
    echo "A: $a_apk ($a_pkg) sha256 $a_sha"
    echo "B: $b_apk ($b_pkg) sha256 $b_sha"
    echo "image: $(adb shell getprop ro.build.flavor 2>/dev/null | tr -d '\r') api $(adb shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r') $(adb shell getprop ro.product.cpu.abilist 2>/dev/null | tr -d '\r')"
    echo "memory: $(adb shell head -1 /proc/meminfo 2>/dev/null | tr -d '\r')"
    echo "cold method: force-stop between runs, no reinstall; warm method: HOME then relaunch, process alive"
    echo "method: adb shell am start -W, TotalTime in ms, alternated A then B within each round"
  } | tee -a "$SHOTS/startup.txt"
  for pair in "$a_apk:$a_pkg" "$b_apk:$b_pkg"; do
    local apk="${pair%:*}" pkg="${pair##*:}"
    if ! adb install -r -t "$apk" >>"$SHOTS/startup.txt" 2>&1; then
      echo "::error::startup: $apk did not install; see $SHOTS/startup.txt" | tee -a "$SHOTS/startup.txt"
      FAILED=1
      return 1
    fi
  done
  # One throwaway launch each: the first start after an install reads the APK and the native library
  # from a cold page cache, and reporting that as the cold start would be reporting the install. It is
  # logged, because a method a reader cannot see in the artifact is a method they cannot check.
  echo "warmup: one throwaway launch of each app after the install, before the cold rounds" | tee -a "$SHOTS/startup.txt"
  for pair in "$a_apk:$a_pkg" "$b_apk:$b_pkg"; do
    adb shell am force-stop "${pair##*:}" >/dev/null 2>&1
    adb shell am start -W -n "${pair##*:}/dev.ruu.app0.MainActivity" >/dev/null 2>&1
  done
  sleep 2
  for i in $(seq 1 "$rounds"); do
    t=$(start_one "$a_pkg" cold); a_cold="$a_cold $t"
    t2=$(start_one "$b_pkg" cold); b_cold="$b_cold $t2"
    echo "cold round $i: A=${t:-no TotalTime} ms B=${t2:-no TotalTime} ms" | tee -a "$SHOTS/startup.txt"
  done
  # Warm: both processes stay alive; HOME then relaunch each in turn, same alternation.
  for pair in "$a_apk:$a_pkg" "$b_apk:$b_pkg"; do
    adb shell am start -W -n "${pair##*:}/dev.ruu.app0.MainActivity" >/dev/null 2>&1
  done
  sleep 2
  for i in $(seq 1 "$rounds"); do
    t=$(start_one "$a_pkg" warm); a_warm="$a_warm $t"
    t2=$(start_one "$b_pkg" warm); b_warm="$b_warm $t2"
    echo "warm round $i: A=${t:-no TotalTime} ms B=${t2:-no TotalTime} ms" | tee -a "$SHOTS/startup.txt"
  done
  startup_stats A "$a_sha" "$a_cold" "$a_warm" || FAILED=1
  startup_stats B "$b_sha" "$b_cold" "$b_warm" || FAILED=1
  startup_delta "$a_cold" "$b_cold" "$a_warm" "$b_warm"
  for pkg in "$a_pkg" "$b_pkg"; do adb shell am force-stop "$pkg" >/dev/null 2>&1; done
  return 0
}

# One launch, one TotalTime. $2 is the word that goes into the failure text (cold or warm).
start_one() { # start_one <package> <cold|warm>
  local pkg="$1" kind="$2" t
  if [ "$kind" = "cold" ]; then adb shell am force-stop "$pkg" >/dev/null 2>&1; sleep 1
  else adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1; sleep 2; fi
  t=$(adb shell am start -W -n "$pkg/dev.ruu.app0.MainActivity" 2>&1 | tr -d '\r' | sed -n 's/^TotalTime: *//p' | head -1)
  printf '%s' "$t"
}

# min, median, max and spread for one app, printed under the app's name and sha. Returns 1 when a run
# produced no number, because a missing reading is a red and not a zero.
startup_stats() { # startup_stats <label> <sha> <cold list> <warm list>
  local label="$1" sha="$2" cold="$3" warm="$4" cmin cmax cmed wmin wmax wmed cspread wspread
  if ! printf '%s' "$cold" | tr -s ' ' '\n' | grep -qv '^$' || ! printf '%s' "$warm" | tr -s ' ' '\n' | grep -qv '^$'; then
    echo "::error::startup: $label produced no readings; see $SHOTS/startup.txt" | tee -a "$SHOTS/startup.txt"
    return 1
  fi
  cmin=$(printf '%s\n' $cold | sort -n | head -1)
  cmax=$(printf '%s\n' $cold | sort -n | tail -1)
  cmed=$(median $cold)
  wmin=$(printf '%s\n' $warm | sort -n | head -1)
  wmax=$(printf '%s\n' $warm | sort -n | tail -1)
  wmed=$(median $warm)
  {
    echo "startup on this emulator: cold min ${cmin} ms, warm min ${wmin} ms, apk sha256 $sha"
    if [ "$cmin" -gt 0 ] 2>/dev/null; then
      cspread=$(awk -v lo="$cmin" -v hi="$cmax" 'BEGIN { printf "%.1f", (hi - lo) * 100 / lo }')
      echo "cold $label: min ${cmin} ms median ${cmed} ms max ${cmax} ms, spread ${cspread}% of the minimum"
    fi
    if [ "$wmin" -gt 0 ] 2>/dev/null; then
      wspread=$(awk -v lo="$wmin" -v hi="$wmax" 'BEGIN { printf "%.1f", (hi - lo) * 100 / lo }')
      echo "warm $label: min ${wmin} ms median ${wmed} ms max ${wmax} ms, spread ${wspread}% of the minimum"
    fi
  } | tee -a "$SHOTS/startup.txt"
  return 0
}

median() { printf '%s\n' "$@" | sort -n | awk '{v[NR]=$1} END { if (NR==0) {print ""; exit} if (NR%2) print v[(NR+1)/2]; else printf "%d\n", (v[NR/2]+v[NR/2+1])/2 }'; }

# The per-round pair, which is the reading that survives drift: what B cost minus what A cost in the
# same round, and the median of those differences. Two lists of the same length, one line each.
startup_delta() { # startup_delta <coldA> <coldB> <warmA> <warmB>
  delta_line cold "$1" "$2" || return 1
  delta_line warm "$3" "$4" || return 1
  return 0
}

delta_line() { # delta_line <cold|warm> <list A> <list B>
  printf '%s\n%s\n' "$2" "$3" | awk -v kind="$1" '
    NR == 1 { n = split($0, x, " "); for (i = 1; i <= n; i++) A[i] = x[i]; next }
    {
      m = split($0, y, " ")
      if (m != n || n == 0) { print "::error::startup: the two apps did not get the same number of " kind " rounds"; exit 1 }
      out = ""
      for (i = 1; i <= m; i++) { D[i] = y[i] - A[i]; out = out " " D[i] }
      for (i = 2; i <= m; i++) { v = D[i]; j = i - 1; while (j >= 1 && D[j] > v) { D[j+1] = D[j]; j-- } D[j+1] = v }
      if (m % 2) med = D[(m+1)/2]; else med = int((D[m/2] + D[m/2+1]) / 2)
      printf "paired %s delta (B - A) per round:%s; median %d ms\n", kind, out, med
    }' | tee -a "$SHOTS/startup.txt"
}


alarm_stage

# Both startup numbers in one job on one device, alternated inside one boot: the app that draws (A)
# and the floor (B). The per-round pair is the reading that survives drift.
startup_pair "$(ls out/nogate/*.apk 2>/dev/null | head -1)" dev.ruu.nogate \
             "$(ls out/min/*.apk 2>/dev/null | head -1)" dev.ruu.min1 || true

cp -f "$SHOTS/kit-3-tapped.png" "$SHOTS/kit.png" 2>/dev/null || true
cp -f "$SHOTS/gpu-3-tapped.png" "$SHOTS/gpu.png" 2>/dev/null || true

ls -l "$SHOTS"
# A missing or tiny screenshot means the app never drew: say so loudly, but do not fail the
# step, because the artifact is still worth having.
for p in kit gpu image; do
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
