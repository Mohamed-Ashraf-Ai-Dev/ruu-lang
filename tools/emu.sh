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

# WHICH STAGES RUN. Unset means every stage, which is what the emulator workflow wants. A comma
# list (EMU_ONLY=arabic) runs only those, so one stage can gate a pull request without paying for
# the other eleven - the arabic stage is 9 seconds of device time, and the job around it is an AVD,
# a boot and one APK build.
EMU_ONLY="${EMU_ONLY:-}"
emu_wants() {                      # emu_wants <stage> -> 0 if this run should run it
  [ -z "$EMU_ONLY" ] && return 0
  case ",$EMU_ONLY," in *",$1,"*) return 0 ;; esac
  return 1
}

# EVERY STAGE GOES THROUGH HERE, so the run can say at the end which stages ran, which were
# skipped and which failed, instead of leaving that to be reconstructed from a 900-line log. A
# stage counts as failed when it returns non-zero OR sets FAILED=1, because both happen in this
# file and only one of them is visible in an exit status.
RAN_STAGES=""
SKIPPED_STAGES=""
FAILED_STAGES=""
emu_stage() {                      # emu_stage <name> <command...>
  local name="$1"; shift
  if ! emu_wants "$name"; then
    SKIPPED_STAGES="$SKIPPED_STAGES $name"
    return 0
  fi
  local before="$FAILED"
  local st=0
  "$@" || st=$?
  RAN_STAGES="$RAN_STAGES $name"
  # A stage that returns non-zero has failed, and the contract block below already says so ("a failed
  # stage sets FAILED=1 and this is the status the job sees"). Until this line existed it did not: the
  # status only reached FAILED_STAGES, the exit code was decided by FAILED alone, and a stage that
  # returned 1 without setting FAILED=1 itself was recorded as failed and the run still exited 0.
  # Every stage but one set FAILED=1 at each failure site, which is why the gap survived; app_stage
  # sets it nowhere, so all seven of its failure paths were non-fatal, including the two the
  # app_entry comment in android-emulator.yml exists to prevent. This makes a non-zero return fatal
  # for every stage, which is what the contract always claimed.
  if [ "$st" -ne 0 ]; then FAILED=1; fi
  if [ "$st" -ne 0 ] || [ "$FAILED" != "$before" ]; then
    FAILED_STAGES="$FAILED_STAGES $name"
  fi
  return 0
}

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
  # out/app is where a REQUESTED app is built (the workflow builds it there so it cannot collide
  # with a demo's APK), so it is searched with the same patterns as out/.
  for apk in "out/$pkg-debug.apk" "out/$pkg.apk" out/"$pkg"-*.apk \
             "out/app/$pkg-debug.apk" "out/app/$pkg.apk" out/app/"$pkg"-*.apk; do
    [ -f "$apk" ] && { printf '%s\n' "$apk"; return 0; }
  done
  # The build may name the file something this file cannot predict. Ask the APKs which package
  # they carry instead of trusting their names.
  for a in out/*.apk out/app/*.apk; do
    [ -f "$a" ] || continue
    if [ "$(apk_package "$a")" = "$pkg" ]; then printf '%s\n' "$a"; return 0; fi
  done
  return 1
}

# THE REQUESTED APP, SEARCHED WHERE THE WORKFLOW BUILDS IT. out/app exists so a requested build cannot
# collide with a demo's APK, and then apk_for looked in out/ first anyway, so a requested app whose
# package matches a demo's was never the APK that got installed. Run 53169083562 is what that costs:
# app_entry=examples/kit-demo-ar/kitdemo.ruu, app_package=dev.ruu.kitdemo, the requested build in
# out/app, and the stage installed out/dev.ruu.kitdemo-debug.apk - the demo's gated APK - launched it
# into its report gate and recorded "app.png is a usable frame of dev.ruu.kitdemo". The picture was of
# the gate, the app in it was the wrong one, and both the package check and png_ok passed.
apk_for_requested() {              # apk_for_requested <package> -> path, or nothing
  local pkg=$1 apk a
  for apk in "out/app/$pkg-debug.apk" "out/app/$pkg.apk" out/app/"$pkg"-*.apk; do
    [ -f "$apk" ] && { printf '%s\n' "$apk"; return 0; }
  done
  for a in out/app/*.apk; do
    [ -f "$a" ] || continue
    if [ "$(apk_package "$a")" = "$pkg" ]; then printf '%s\n' "$a"; return 0; fi
  done
  # A dispatch that names no entry builds nothing in out/app; fall back to the ordinary search so a
  # run with no requested app behaves exactly as it did before this function existed.
  apk_for "$pkg"
}

apk_or_fail() {                    # apk_or_fail <stage> <package> [requested] -> path, or 1 having said why
  local apk finder=apk_for
  # THE APP STAGE ASKS FOR THE REQUESTED BUILD FIRST. apk_for searches out/ before out/app, which is
  # right for the demo stages and wrong for the one stage whose subject is the requested app: when the
  # requested app shares a package name with a demo, the demo's APK is what a plain search finds.
  [ "${3:-}" = requested ] && finder=apk_for_requested
  if apk=$("$finder" "$2") && [ -n "$apk" ]; then printf '%s\n' "$apk"; return 0; fi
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
    _pf=$(adb shell service check input 2>/dev/null  || true)
    if grep -q found <<<"$_pf"; then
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
    _pf=$(adb logcat -d -s ruu:I 2>/dev/null  || true)
    if grep -qE "$pat" <<<"$_pf"; then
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
    _pf=$(adb shell "run-as $pkg sh -c 'cat files/crashlog.txt'" 2>/dev/null  || true)
    if grep -Eq "$pat" <<<"$_pf"; then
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
#
# A picture that is missing, empty, unreadable or a solid frame is a FAILURE of the stage that asked
# for it, not a note. This used to be `adb exec-out screencap -p > ... || true` with the only checks
# on app.png and arabic.png, so image.png, sound.png and the three menu/tap stages could produce no
# picture at all and leave their stage green - the same defect that let a blank device row pass for a
# week, narrowed instead of closed. The check lives in this helper, on every picture, so a caller
# cannot forget it and a stage that draws nothing cannot look like a stage that passed.
shoot() {
  local pkg=$1
  local png=$2
  local wait_s=$3
  adb exec-out screencap -p > "$SHOTS/$png" || true
  if ! python3 tools/png_ok.py "$SHOTS/$png"; then
    echo "::error::no usable screenshot of $pkg for '$png': $SHOTS/$png is missing, empty, unreadable or a solid frame, so this stage has no picture to show for itself" | tee -a "$SHOTS/taps.txt"
    FAILED=1
  fi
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

emu_stage kit run_app dev.ruu.kitdemo kit 90
emu_stage gpu run_app dev.ruu.gpu2 gpu 90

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

emu_stage image image_stage
emu_stage sound sound_stage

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

# THE IMG ENCODER, ON THE DEVICE. The row this exists for is a heap corruption that was a
# DECLARATION: stbi_write_png_to_func's seventh argument is ptrdiff_t and the glue declared it int,
# so it travelled on the stack with the upper half of its slot uninitialised and stb read a stride of
# 139,908,559,667,488 where the true one is 288. On the host that looked like heap corruption and it
# took a guard-page allocator to name it. It has never run on arm64, and a binding that can corrupt
# the heap on a normal call has to be run on the target it ships to.
#
# THE ASSERTION IS ON THE TWO NUMBERS, not on a line having appeared. 814 and 15507 are the byte
# counts the host build produces for these two images, and a valid PNG of the wrong size is exactly
# what a plausible-but-wrong stride produces - a check on "mismatches=0" alone would have passed the
# original defect if stb had read a stride that happened to be reasonable.
#
# THE PROGRAM IS THE SAME FILE the host test runs (tests/img/roundtrip.ruu, images embedded as hex),
# so a green here and a green there are the same assertion compiled twice, not two programs that
# happen to agree.
#
# NOT COVERED, and said here rather than left to be assumed: img::encode_jpg. A JPEG round trip is
# lossy, so a pixel comparison cannot assert anything about it and this stage does not run it.
imgrt_stage() {
  local apk dump
  apk=$(apk_for dev.ruu.imgrt || true)
  if [ -z "$apk" ] && command -v node >/dev/null 2>&1; then
    echo "== build the img round-trip" | tee -a "$SHOTS/taps.txt"
    node bin/ruu.js build android tests/img/roundtrip.ruu --package=dev.ruu.imgrt \
      --name="Ruu Img Roundtrip" --version-code=1 --out=out >>"$SHOTS/imgrt-build.txt" 2>&1 || true
    apk=$(apk_for dev.ruu.imgrt || true)
  fi
  if [ -z "$apk" ]; then
    echo "::error::no imgrt APK in out/ and it could not be built: the device img round-trip did not run" | tee -a "$SHOTS/taps.txt"
    { echo "out/ holds:"; ls -l out 2>/dev/null | sed 's/^/  /'; } | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  install_strict "$apk" dev.ruu.imgrt
  launch dev.ruu.imgrt program
  if wait_for_log dev.ruu.imgrt "RUU-IMG-ROUNDTRIP-PASS" 120; then
    dump=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'imgrt ' | tail -20)
    printf '%s\n' "$dump" | tee -a "$SHOTS/taps.txt"
    # The dump is raw logcat, so every line carries "MM-DD HH:MM:SS.mmm  pid  tid I ruu     : " and an
    # anchored pattern can never match it. The arabic stage strips exactly this prefix before its
    # assertions, for exactly this reason (the comment above `fails=$(arabic_assertions ...)` says so,
    # and says why loosening the patterns instead would let a substring in a crash dump pass as a
    # value). Same expression, same order, and the two patterns below stay anchored and unchanged.
    stripped=$(printf '%s\n' "$dump" | sed -E 's/^[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}[ ]+[0-9]+[ ]+[0-9]+ [A-Z] [^:]*: //')
    if printf '%s\n' "$stripped" | grep -qx 'imgrt coin.png 72x72 png=814 mismatches=0' \
       && printf '%s\n' "$stripped" | grep -qx 'imgrt ui-demo-canvas.png 644x404 png=15507 mismatches=0'; then
      echo "img: both images encode to the host's byte counts with every pixel identical on the device" | tee -a "$SHOTS/taps.txt"
    else
      echo "::error::the device's img round-trip did not print the host's two lines (814/0 and 15507/0); see above" | tee -a "$SHOTS/taps.txt"
      FAILED=1
    fi
    echo "img: img::encode_jpg is NOT covered here - a JPEG round trip is lossy and cannot be asserted on pixels" | tee -a "$SHOTS/taps.txt"
  else
    echo "::error::the img round-trip did not report RUU-IMG-ROUNDTRIP-PASS on the device" | tee -a "$SHOTS/taps.txt"
    dump_state dev.ruu.imgrt imgrt-fail
    FAILED=1
    return 1
  fi
  adb shell am force-stop dev.ruu.imgrt >/dev/null 2>&1 || true
}

emu_stage sqlite sqlite_stage
emu_stage imgrt imgrt_stage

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

emu_stage fontprobe fontprobe_stage

# The wrapper's own log: files/crashlog.txt through run-as, plus logcat tag ruu. Either can carry a line.
wrapper_log() { # <pkg>
  adb shell "run-as $1 sh -c 'cat files/crashlog.txt'" 2>/dev/null
  adb logcat -d -s ruu:I 2>/dev/null
}

# DID THE PROGRAM PRINT WHAT IT WAS SUPPOSED TO? A screenshot cannot answer that: the app stage
# installs, launches and photographs, so it is green with the expected output missing entirely, and
# a console example whose whole point is its printed lines passes it having printed nothing. That is
# the same defect as a lint that linted nothing, in the one place this repository had not closed it.
#
# RUU_REQUIRE_LOG is one or more extended regular expressions (grep -E) separated by ";;", each
# matched against the ruu logcat tag, which is where print goes on Android: an app has no stdout, so
# the runtime emits __android_log_write(4, "ruu", ...). EVERY pattern must match some line - a list
# that stopped at its first hit would assert one line and look like it asserted all of them. Setting
# it also asserts a THIRD thing: the wrapper reported "program stopped: code 0", because an app that
# printed its lines and then died has not passed. A value that is only whitespace is NOT a pattern:
# grep -E matches the logcat line's own column padding, so '   ' passes vacuously, which is the same
# defect this exists to remove. Each piece is trimmed and a piece left empty is dropped, so '   ' hits
# the "holds no pattern" failure below. UNSET (or empty) means no check at all, and that is on
# purpose: an input nobody set must not fail every device job, which is a different thing from an
# input that looks set and asserts nothing. The Map example is the case this exists for, four lines:
#   'words 18 distinct 12 capacity 16;;the=5 fox=2 dog=2 cat=0;;consistent true;;first the quick brown fox'
require_log() { # <pkg> [need-stopped]
  # The second argument is whether the wrapper must ALSO have reported "program stopped: code 0".
  # An app that runs until it is killed cannot satisfy that, and it is still a program whose
  # printed lines are a contract - physlab is one: it draws and loops forever. So the caller says
  # which check it wants rather than the function assuming every app returns.
  local pkg="$1" need_stopped="${2:-true}" log hit stopped pat piece missing=""
  local -a pats=()
  log=$(adb logcat -d -s ruu:I 2>/dev/null || true)
  while IFS= read -r piece; do
    # Trim leading and trailing whitespace. Trimming cannot cost a match: grep -E matches anywhere
    # on the line, so a pattern with padding around it matches the same lines without the padding.
    piece="${piece#"${piece%%[![:space:]]*}"}"
    piece="${piece%"${piece##*[![:space:]]}"}"
    [ -n "$piece" ] && pats+=("$piece")
  done < <(printf '%s\n' "$RUU_REQUIRE_LOG" | sed 's/;;/\n/g')
  if [ "${#pats[@]}" -eq 0 ]; then
    echo "::error::RUU_REQUIRE_LOG is set but holds no pattern, so it asserts nothing: give a regex or unset it" | tee -a "$SHOTS/taps.txt"
    return 1
  fi
  for pat in "${pats[@]}"; do
    hit=$(printf '%s\n' "$log" | grep -E -m1 -- "$pat" || true)
    if [ -z "$hit" ]; then
      missing="$missing /$pat/"
    else
      echo "required log: $hit" | tee -a "$SHOTS/taps.txt"
    fi
  done
  if [ -n "$missing" ]; then
    echo "::error::$pkg printed no line matching$missing on the ruu logcat tag, so its expected output is absent" | tee -a "$SHOTS/taps.txt"
    printf '%s\n' "$log" | tail -20 | tee -a "$SHOTS/taps.txt"
    return 1
  fi
  if [ "$need_stopped" != "true" ]; then
    echo "required log: $pkg's lines are present; this app is not expected to return, so no exit status is asserted" | tee -a "$SHOTS/taps.txt"
    return 0
  fi
  stopped=$(printf '%s\n' "$log" | grep -o 'program stopped: code [0-9][0-9]*' | tail -1)
  if [ "$stopped" != "program stopped: code 0" ]; then
    echo "::error::$pkg printed its required lines but did not finish cleanly (${stopped:-no 'program stopped' line on the ruu tag at all})" | tee -a "$SHOTS/taps.txt"
    return 1
  fi
  echo "finished: $stopped" | tee -a "$SHOTS/taps.txt"
  return 0
}

# SHAPED ARABIC ON THE DEVICE, THROUGH THE ORDINARY TEXT CALL. The shaped path has been proven on a
# host and in pixels on the kit's own surface; nothing has proven it reaches a screen on a device
# through the call an app actually makes. examples/android-arabic draws one word with gfxtext::text
# (the same call an app that never loads a font makes) and prints its lines, frozen in its source as
# a contract: the shaped and bitmap canvas checksums, whether they differ, the shaped checksum again
# on a fresh canvas, whether gfxtext::text equals font::draw_right at the same box and anchor, how far
# that pixel anchor is from the fixed-point one (it is not zero, and the fraction is the point), and
# the per-draw cost of each path as batch averages.
#
# This pass asserts what would otherwise only be printed: both checksums are there, they differ (or
# nothing was shaped and the run means nothing), the shaped checksum is stable across two draws, the
# dispatch IS font::draw_right at the same box AND is not the left-anchored draw at that box (a pair,
# because an equality alone cannot show that it could tell the two apart), and the pixel width is the
# floor of the fixed-point width, which is a bracket that goes red on 1/256 px of drift in either
# direction. It no longer asserts that the dispatch equals shapedraw::draw_rtl bit for bit:
# font:: draws in pixels, so a line whose width carries a fraction lands on a different pixel by
# design (255/256 px for this word at this size). The timings are copied into the log rather than
# asserted - they are a measurement, and a measurement is not a pass condition.
arabic_assertions() { # <assert log> - prints one line per assertion the capture fails
  local f=$1
  grep -qE '^shaped_checksum [0-9]+' "$f" || echo "::error::arabic: the app never printed shaped_checksum - nothing was shaped"
  grep -qE '^bitmap_checksum [0-9]+' "$f" || echo "::error::arabic: the app never printed bitmap_checksum - the comparison has no other side"
  grep -qx 'checksums_differ true' "$f" || echo "::error::arabic: the shaped canvas is the bitmap canvas, so the shaped path did not run"
  grep -qx 'checksum_stable true' "$f" || echo "::error::arabic: the shaped checksum moved between two draws of the same word"
  grep -qE '^draw_rtl_checksum [0-9]+' "$f" || echo "::error::arabic: the app never printed draw_rtl_checksum - the fixed-point reference draw is missing"
  grep -qx 'dispatch_equals_font_draw_right true' "$f" || echo "::error::arabic: gfxtext::text is not font::draw_right at the same box, anchor and px - the dispatch is on another draw path, or bidi sent this word down the left-anchored branch"
  grep -qx 'dispatch_control_differs true' "$f" || echo "::error::arabic: the left-anchored draw at the same box produced the dispatch's own pixels - the comparison cannot tell draw from draw_right, so the equality above proves nothing"
  grep -qx 'dispatch_anchor_is_floor true' "$f" || echo "::error::arabic: the pixel width is not the floor of the fixed-point width - the rounding rule moved by at least 1/256 px"
  # The marks: the ayah ring and a U+0600 sign, each through the same call as the word.
  grep -qE '^ayah_checksum [0-9]+' "$f" || echo "::error::arabic: the app never printed ayah_checksum - the ayah string was not drawn"
  grep -qx 'ayah_checksums_differ true' "$f" || echo "::error::arabic: the ayah string's shaped canvas is its bitmap canvas, so it did not take the shaped path"
  grep -qx 'ayah_checksum_stable true' "$f" || echo "::error::arabic: the ayah checksum moved between two draws"
  grep -qE '^sanah_checksum [0-9]+' "$f" || echo "::error::arabic: the app never printed sanah_checksum - the U+0600 string was not drawn"
  grep -qx 'sanah_checksums_differ true' "$f" || echo "::error::arabic: the U+0600 string's shaped canvas is its bitmap canvas"
  # The one assertion here about the picture rather than a relationship: the digits' ink lies inside
  # the ring's own advance span. When the font's placement rule does not fire, the number is drawn
  # beside an empty ring - which is exactly what a person sees - and this fails on the pixels.
  grep -qx 'ayah_number_inside_ring true' "$f" || echo "::error::arabic: the ayah number's ink is not inside the ring's span: the number is drawn beside the ring, not in it"
  grep -qE '^ayah_ink_lo [0-9-]+ ayah_ink_hi [0-9-]+ ring_x [0-9-]+ ring_w [0-9-]+' "$f" || echo "::error::arabic: the ink assertion printed no numbers, so a pass cannot be read"
  # The control: the number drawn as its own run after the ring's advance, which is the old defect.
  # It must FAIL the same test, or the test cannot see the thing it exists to see.
  grep -qE '^ayah_control_ink_lo [0-9-]+ ayah_control_ink_hi [0-9-]+' "$f" || echo "::error::arabic: the ink assertion printed no control span, so nothing shows it can fail"
  grep -qx 'ayah_control_inside_ring false' "$f" || echo "::error::arabic: the control (number beside the ring) passed the inside-the-ring test, so that test cannot fail and proves nothing"
  # The instrument checks. A span wider than 200 px is the scan reading the background as ink: gfx's
  # cleared pixel is 0x000000FF, not 0, and comparing against 0 made the whole band ink. And a case
  # whose span equals its control's span is not evidence in either direction.
  grep -qE '^ayah_scan_span_px [0-9]+' "$f" || echo "::error::arabic: the scan printed no span width, so a broken scan cannot be told from a layout red"
  awk '/^ayah_scan_span_px /{ if ($2 + 0 > 200) { print "::error::arabic: the ayah ink span is " $2 " px wide; a number drawn at x 60..95 cannot cover that, so the scan is reading the background as ink" } }' "$f"
  grep -qx 'case_and_control_differ true' "$f" || echo "::error::arabic: the case and the control report the same ink span, so the measurement cannot tell the ring from the number beside it"
}

arabic_stage() {
  local pkg=dev.ruu.arabic apk log bad=0 fails
  apk=$(apk_or_fail arabic "$pkg") || { FAILED=1; return 1; }
  install_strict "$apk" "$pkg" || { FAILED=1; return 1; }
  launch "$pkg"
  if ! wait_for_log "$pkg" "checksum_stable" 180; then
    dump_state "$pkg" arabic-fail
    FAILED=1
    return 1
  fi
  # The picture is taken after the app says its final frame is up. checksum_stable comes from the
  # assertions, which run before the timing loops and long before the frame is composed, so a
  # screencap taken then photographs whatever surface the app had at that moment - not the frame with
  # the word, the ayah ring and the U+0600 sign on it.
  if ! wait_for_log "$pkg" "frame_shown" 180; then
    echo "arabic: the app never printed frame_shown, so the screenshot below is not the frame the app draws" | tee -a "$SHOTS/taps.txt"
  fi
  # The picture this stage paints, best effort. A screencap that fails is logged and the stage
  # carries on: a missing screenshot is not a failing assertion about Arabic.
  if ! adb exec-out screencap -p > "$SHOTS/arabic.png" 2>/dev/null || [ ! -s "$SHOTS/arabic.png" ]; then
    rm -f "$SHOTS/arabic.png"
    echo "arabic: screencap produced no file; the stage has no picture and the assertions are unaffected" | tee -a "$SHOTS/taps.txt"
  fi
  log=$(wrapper_log "$pkg")
  printf '%s\n' "$log" > "$SHOTS/arabic.log"
  # A capture that produced nothing is a broken harness, not a failing product. This is what hid the
  # real state on the first device run: wrapper_log was defined below this function, so bash printed
  # "command not found", the log was empty, and all five assertions below fired on an empty string -
  # including "the app never printed shaped_checksum", which was simply false.
  if [ -z "$(printf '%s' "$log" | tr -d '[:space:]')" ]; then
    echo "::error::arabic: the app's log is empty - the capture failed, so no assertion below would mean anything" | tee -a "$SHOTS/taps.txt"
    dump_state "$pkg" arabic-fail
    FAILED=1
    return 1
  fi
  # The capture is adb logcat, so every line carries "MM-DD HH:MM:SS.mmm  pid  tid I ruu     : ", and
  # an anchored ^pattern can never match it. The raw capture stays exactly as captured in
  # shots/arabic.log; the assertions read this copy, with that one prefix stripped and the patterns
  # unchanged. Loosening the patterns instead would let a substring from a crash dump pass as a value.
  sed -E 's/^[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}[ ]+[0-9]+[ ]+[0-9]+ [A-Z] [^:]*: //' \
    "$SHOTS/arabic.log" > "$SHOTS/arabic.assert.log"
  fails=$(arabic_assertions "$SHOTS/arabic.assert.log")
  if [ -n "$fails" ]; then
    printf '%s\n' "$fails" | tee -a "$SHOTS/taps.txt"
    bad=1
  fi
  # NEGATIVE CONTROL: the reader must go red on a capture that lacks the line, or a green here would
  # prove nothing. Five copies of the real assert log with one line deleted each, and two with a line
  # present and FALSE, go through the same reader the stage just used, and the expected message is
  # required from each.
  #
  # THE OUTPUT IS CAPTURED, NOT PIPED, and that is the fix for the first device run. This used to be
  # `arabic_assertions file | grep -q message`: grep -q exits at the first match, the reader's next
  # echo gets SIGPIPE, and with `set -o pipefail` the pipeline reports 141 even though the reader
  # reported exactly the right thing - so both controls printed CONTROL FAILED while the instrument
  # was working, and the stage said its own green meant nothing. A control that cannot pass is as
  # useless as one that cannot fail.
  control_check() { # <label> <mutated capture> <substring the reader must print>
    local label=$1 file=$2 want=$3 out
    out=$(arabic_assertions "$file")
    case "$out" in
      *"$want"*) echo "control ok: the reader reported $label" ;;
      *) echo "CONTROL FAILED: the reader did not notice $label (expected '$want'); the reader said: ${out:-<nothing>}" ;;
    esac
  }
  grep -vE '^shaped_checksum [0-9]+' "$SHOTS/arabic.assert.log" > "$SHOTS/arabic-control-no-shaped.log"
  grep -vx 'checksums_differ true' "$SHOTS/arabic.assert.log" > "$SHOTS/arabic-control-no-differ.log"
  grep -vx 'dispatch_equals_font_draw_right true' "$SHOTS/arabic.assert.log" > "$SHOTS/arabic-control-no-dispatch.log"
  grep -vx 'dispatch_control_differs true' "$SHOTS/arabic.assert.log" > "$SHOTS/arabic-control-no-control.log"
  grep -vx 'dispatch_anchor_is_floor true' "$SHOTS/arabic.assert.log" > "$SHOTS/arabic-control-no-floor.log"
  # The value controls: the line present and FALSE. A reader that only checked for the line's existence
  # would pass these, and that is the shape this whole item exists to remove.
  sed 's/^dispatch_equals_font_draw_right true$/dispatch_equals_font_draw_right false/' "$SHOTS/arabic.assert.log" > "$SHOTS/arabic-control-dispatch-false.log"
  sed 's/^dispatch_anchor_is_floor true$/dispatch_anchor_is_floor false/' "$SHOTS/arabic.assert.log" > "$SHOTS/arabic-control-floor-false.log"
  {
    echo "== control 1: the shaped_checksum line deleted from the capture"
    control_check "a missing shaped_checksum" "$SHOTS/arabic-control-no-shaped.log" 'never printed shaped_checksum'
    echo "== control 2: the checksums_differ true line deleted from the capture"
    control_check "a missing checksums_differ true" "$SHOTS/arabic-control-no-differ.log" 'the shaped canvas is the bitmap canvas'
    echo "== control 3: the dispatch_equals_font_draw_right line deleted from the capture"
    control_check "a missing dispatch_equals_font_draw_right" "$SHOTS/arabic-control-no-dispatch.log" 'is not font::draw_right'
    echo "== control 4: the dispatch_control_differs line deleted from the capture"
    control_check "a missing dispatch_control_differs" "$SHOTS/arabic-control-no-control.log" 'cannot tell draw from draw_right'
    echo "== control 5: the dispatch_anchor_is_floor line deleted from the capture"
    control_check "a missing dispatch_anchor_is_floor" "$SHOTS/arabic-control-no-floor.log" 'is not the floor of the fixed-point width'
    echo "== control 6: dispatch_equals_font_draw_right present and FALSE"
    control_check "a false dispatch_equals_font_draw_right" "$SHOTS/arabic-control-dispatch-false.log" 'is not font::draw_right'
    echo "== control 7: dispatch_anchor_is_floor present and FALSE"
    control_check "a false dispatch_anchor_is_floor" "$SHOTS/arabic-control-floor-false.log" 'is not the floor of the fixed-point width'
  } > "$SHOTS/arabic-control.log" 2>&1
  tee -a "$SHOTS/taps.txt" < "$SHOTS/arabic-control.log"
  if grep -q 'CONTROL FAILED' "$SHOTS/arabic-control.log"; then
    echo "::error::arabic: the assertion reader cannot fail on a capture that lacks the line, so a green here would prove nothing" | tee -a "$SHOTS/taps.txt"
    bad=1
  fi
  # The number the atlas decision rests on, in the log where it can be read later. Batch averages:
  # the only clock is milliseconds, so one draw is below its resolution.
  grep -E '^(clock ms granularity|shaped_hms|bitmap_hms|ratio_median|loaded (true|false))' "$SHOTS/arabic.assert.log" | tee -a "$SHOTS/taps.txt"
  if [ "$bad" -ne 0 ]; then
    dump_state "$pkg" arabic-fail
    FAILED=1
    return 1
  fi
  return 0
}

emu_stage arabic arabic_stage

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
  # The listing is read into a variable first. `grep -q` exits on its first match and the unzip
  # feeding it takes the SIGPIPE, which under pipefail turns a present asset into a missing one.
  if [ -n "$gapk" ] && ! { _pf=$(unzip -Z1 "$gapk" 2>/dev/null || true); grep -qx 'assets/ruu_gate' <<<"$_pf"; }; then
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

emu_stage menu-kit menu_stage dev.ruu.kitdemo kit
emu_stage menu-gpu menu_stage dev.ruu.gpu2 gpu

# A TAP AT A BUTTON'S EXACT CENTRE MUST START ITS STAGE. A device owner reported that every gate button
# only worked when tapped above it, a constant vertical offset. The dump gives each button's bounds; this
# taps the centre of each in turn and requires the stage to start (the wrapper writes "tap: <stage>" to
# files/crashlog.txt and logcat tag ruu). When the centre tap does not start it, taps at -40, -80, -120, -160, -200 px are tried
# and every result is printed, so the offset in pixels is in the log, and the run fails either way.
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
emu_stage gatetap gate_tap_stage dev.ruu.kitdemo kit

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

emu_stage alarm alarm_stage

# THE SOAK: HOLD THE APP UP FOR MINUTES AND SAMPLE ITS FRAMES INSTEAD OF PHOTOGRAPHING IT ONCE.
#
# WHY THIS EXISTS. Every measurement this repo has of a running app is one photograph taken eight
# seconds after launch, and the only program meant to run for minutes draws only when dirty - so a
# frame that looks right cannot tell an app drawing at 60 Hz from one that stopped drawing at all.
# "Apps respond slowly" is a row that has never had a number behind it for longer than one frame.
#
# WHAT IT MEASURES, three things per sample, because each of them fails differently:
#   FRAMES   from `dumpsys SurfaceFlinger --latency` on the app's own layer, which is the frame clock
#            a native surface actually reports. An app that stopped drawing reads 0 new frames, and
#            that is a result rather than a missing measurement.
#   INTERVAL the median and p90 spacing between consecutive presented frames, in ms. A steady 60 Hz
#            frame is 16.7 ms; a janky one has a p90 far above its median.
#   CPU      utime+stime from /proc/<pid>/stat across the window, as a percentage of one core. An app
#            that draws nothing and still burns a core is spinning; one that draws nothing and burns
#            nothing is idle by design, which is a different sentence to write about it.
# RUU_APP_SOAK_MINUTES=0, the default, skips all of it: a dispatch that does not ask for a soak runs
# exactly what it ran before this function existed.
soak_app() {
  local pkg="$1" pid="$2"
  local minutes="${RUU_APP_SOAK_MINUTES:-0}"
  if [ -z "$minutes" ] || [ "$minutes" = "0" ]; then return 0; fi
  case "$minutes" in
    *[!0-9]*)
      echo "::error::RUU_APP_SOAK_MINUTES='$minutes' is not a whole number of minutes, so the soak has no length to run for" | tee -a "$SHOTS/taps.txt"
      return 1 ;;
  esac
  if [ "$minutes" -gt 20 ]; then
    echo "::error::RUU_APP_SOAK_MINUTES=$minutes is past the 20-minute cap: this job has a 60-minute clock and the stages around the app need the rest of it" | tee -a "$SHOTS/taps.txt"
    return 1
  fi
  local out="$SHOTS/soak.txt"
  local layer
  layer=$(adb shell dumpsys SurfaceFlinger --list 2>/dev/null | tr -d '\r' | grep -i -- "$pkg" | tail -1)
  : > "$out"
  {
    echo "# soak of $pkg (pid $pid) for $minutes minute(s), one sample every 10 s"
    echo "# layer=${layer:-none-found}"
    printf '# %6s %7s %7s %8s %10s %8s %8s %s\n' sample seconds new_frames frames median_ms p90_ms cpu_pct pid
  } >> "$out"

  # utime+stime in jiffies. The comm field can hold spaces and parentheses, so the fields are counted
  # from the closing one rather than from the start of the line.
  soak_cpu() {
    adb shell cat "/proc/$pid/stat" 2>/dev/null | tr -d '\r' |
      awk '{ for (i=1;i<=NF;i++) if ($i ~ /\)$/) { print $(i+12) + $(i+13); exit } }'
  }

  local start now sample=0 prev_max=0 prev_cpu prev_t first_cpu="" first_t=""
  local lat="$SHOTS/.soak-latency.txt"
  start=$(date +%s); prev_t=$start; prev_cpu=$(soak_cpu); first_cpu=$prev_cpu; first_t=$start
  local deadline=$((start + minutes * 60))
  while :; do
    now=$(date +%s)
    if [ "$now" -ge "$deadline" ]; then break; fi
    sleep 10
    now=$(date +%s)
    sample=$((sample + 1))
    if [ -n "$layer" ]; then
      adb shell dumpsys SurfaceFlinger --latency "$layer" 2>/dev/null | tr -d '\r' > "$lat"
    else
      : > "$lat"
    fi
    local measured newframes median p90
    measured=$(awk -v pmax="$prev_max" '
      { if (NF >= 3 && $2 ~ /^[0-9]+$/ && ($2 + 0) > 0) t[n++] = $2 + 0 }
      END {
        m = 0;
        for (i = 1; i < n; i++) { d = (t[i] - t[i-1]) / 1000000.0; if (d > 0) iv[m++] = d }
        for (i = 1; i < m; i++) { v = iv[i]; j = i - 1; while (j >= 0 && iv[j] > v) { iv[j+1] = iv[j]; j-- } iv[j+1] = v }
        med = 0; p90 = 0;
        if (m > 0) { med = iv[int((m - 1) / 2)]; p90 = iv[int((m - 1) * 0.9)] }
        nf = 0; mx = 0;
        for (i = 0; i < n; i++) { if (t[i] > pmax) nf++; if (t[i] > mx) mx = t[i] }
        printf "%d %.2f %.2f %d %d\n", nf, med, p90, n, mx
      }' "$lat" 2>/dev/null)
    newframes=$(echo "$measured" | cut -d' ' -f1); median=$(echo "$measured" | cut -d' ' -f2)
    p90=$(echo "$measured" | cut -d' ' -f3); local inbuf=$(echo "$measured" | cut -d' ' -f4)
    local maxt=$(echo "$measured" | cut -d' ' -f5)
    if [ -n "$maxt" ] && [ "$maxt" != "0" ]; then prev_max=$maxt; fi
    local cpu now_cpu alive cpu_pct="-"
    now_cpu=$(soak_cpu)
    alive=$(adb shell pidof "$pkg" 2>/dev/null | tr -d '\r')
    if [ -n "$now_cpu" ] && [ -n "$prev_cpu" ]; then
      cpu_pct=$(awk -v a="$prev_cpu" -v b="$now_cpu" -v dt="$((now - prev_t))" 'BEGIN { if (dt <= 0) { print "-"; exit } printf "%.1f", (b - a) / dt }')
      prev_cpu=$now_cpu
    fi
    prev_t=$now
    printf '  %6d %7d %7s %8s %10s %8s %8s %s\n' "$sample" "$((now - start))" "${newframes:-0}" "${inbuf:-0}" "${median:-0}" "${p90:-0}" "${cpu_pct:--}" "${alive:-gone}" >> "$out"
    if [ -z "$alive" ]; then
      echo "soak: $pkg is gone at sample $sample ($((now - start)) s in)" | tee -a "$SHOTS/taps.txt"
      break
    fi
  done

  # The whole window in one line, so a reader who never opens the sample table still gets a number.
  local end_cpu end_t total_frames
  end_t=$(date +%s); end_cpu=$(soak_cpu)
  total_frames=$(awk 'NR > 3 && $3 != "" { s += $3 } END { print s + 0 }' "$out")
  {
    printf '# window %d s, %d samples, %d new frames presented, cpu %s jiffies over %d s\n' \
      "$((end_t - start))" "$sample" "$total_frames" \
      "$(awk -v a="$first_cpu" -v b="$end_cpu" 'BEGIN { if (a == "" || b == "") { print "unmeasured"; exit } print (b - a) }')" "$((end_t - start))"
  } >> "$out"
  if [ "$sample" -gt 0 ]; then
    shoot "$pkg" app-soak.png 0 || true
  fi
  echo "soak: $pkg held for $((end_t - start)) s in $sample samples, $total_frames new frames; the samples are in soak.txt" | tee -a "$SHOTS/taps.txt"
  local final_pid
  final_pid=$(adb shell pidof "$pkg" 2>/dev/null | tr -d '\r')
  if [ -z "$final_pid" ]; then
    echo "::error::soak: $pkg did not survive the soak (pid $pid gone at the end); an app that is supposed to run for minutes stopped before the window closed, and soak.txt says at which sample" | tee -a "$SHOTS/taps.txt"
    return 1
  fi
  return 0
}

# THE REQUESTED APP. Every other stage in this file is about one named demo; this one is about
# whatever app the workflow was asked for, which is the question "what does this app look like on a
# device" that comes back every time a screen is called cheap. The package arrives as
# RUU_APP_PACKAGE and empty means nothing was requested, in which case this stage does not run and
# the run is the run it always was.
#
# IT FAILS LOUDLY AND IN THREE PLACES: no package, an app that is not running when the picture is
# taken, and a picture that is not a usable PNG. The last one is tools/png_ok.py, which reads the
# bytes - a zero-byte file and a frame of solid black both mean the app did not draw, and a check
# that only looks for the path passes on both.
app_stage() {
  local pkg="${RUU_APP_PACKAGE:-}"
  if [ -z "$pkg" ]; then
    echo "::error::the app stage ran with no RUU_APP_PACKAGE, so there is no package to install"
    return 1
  fi
  local apk
  apk=$(apk_or_fail app "$pkg" requested) || return 1
  install_strict "$apk" "$pkg" || return 1
  launch "$pkg"
  local pid
  pid=$(adb shell pidof "$pkg" 2>/dev/null | tr -d '\r')
  if [ -z "$pid" ]; then
    echo "::error::$pkg is not running after launch, so a screenshot would show the launcher and not the app" | tee -a "$SHOTS/taps.txt"
    dump_state "$pkg" app
    return 1
  fi
  # The frame has to be on the screen before the capture: an app that has not drawn yet screenshots
  # as a blank surface.
  sleep "${RUU_APP_WAIT:-8}"
  # THE REPORT GATE IS A SCREEN AND NOT A PICTURE OF THE APP. A build with --report-gate opens on
  # three buttons and waits for a tap; run 53169083562 photographed exactly that, and png_ok called
  # it "a usable frame of dev.ruu.kitdemo" because a gate is neither empty nor a solid colour. Tap
  # the button that starts the program, the same one a person would press, and then capture.
  local glog
  glog=$(wrapper_log "$pkg" 2>/dev/null || true)
  if printf '%s\n' "$glog" | grep -q 'report gate shown, waiting for a tap'; then
    echo "app: $pkg opened on the report gate; tapping \"Run the program\" before the capture" | tee -a "$SHOTS/taps.txt"
    tap_label "Run the program" || echo "::warning::the \"Run the program\" tap did not land; the check below decides whether the capture is usable" | tee -a "$SHOTS/taps.txt"
    sleep 3
  fi
  shoot "$pkg" app.png 0
  if ! python3 tools/png_ok.py "$SHOTS/app.png"; then
    echo "::error::no usable screenshot of $pkg (package $pkg, pid $pid): $SHOTS/app.png is missing, empty, unreadable or a solid frame" | tee -a "$SHOTS/taps.txt"
    dump_state "$pkg" app-fail
    return 1
  fi
  # AND THE CAPTURE IS REFUSED WHEN THE GATE IS WHAT IT CAUGHT, in the gate's own words. A frame
  # that is neither empty nor solid passes png_ok whether it shows the app or the screen in front of
  # it, so the log has to say which: the wrapper prints "report gate shown, waiting for a tap" when
  # it is holding the program back, and it prints "native returned; drawing" when the program has
  # the frame. Both are quoted in the failure so the next reader sees the evidence and not a verdict.
  # THE ORDER IS THE TEST, NOT THE PRESENCE. A log that spans two launches carries the previous
  # program's "native returned; drawing" above this launch's gate line, so asking whether the program
  # line exists answers yes on the very capture this refuses - the motivating case did not trip the
  # first version of this check, and it is written against the real log from run 53169083562, which
  # holds both. What decides it is which line came LAST: a gate line after every program line means
  # the frame on screen is the gate.
  glog=$(wrapper_log "$pkg" 2>/dev/null || true)
  glast=$(printf '%s\n' "$glog" | grep -n 'report gate shown, waiting for a tap' | tail -1 | cut -d: -f1)
  plast=$(printf '%s\n' "$glog" | grep -nE 'native returned; drawing|stage program started|run: main returned|program stopped' | tail -1 | cut -d: -f1)
  if [ -n "$glast" ] && { [ -z "$plast" ] || [ "$glast" -gt "$plast" ]; }; then
    echo "::error::app.png is the REPORT GATE and not $pkg: the wrapper's last line of its kind is \"report gate shown, waiting for a tap\" (line $glast) with no program start after it (last program line: ${plast:-none}). A gate screen is neither empty nor solid, so png_ok accepts it - which is how run 53169083562 recorded \"a usable frame of dev.ruu.kitdemo\" over a picture of three buttons. The picture is at $SHOTS/app.png." | tee -a "$SHOTS/taps.txt"
    dump_state "$pkg" app-gate
    return 1
  fi
  echo "app.png is a usable frame of $pkg (pid $pid)" | tee -a "$SHOTS/taps.txt"

  # DID THE KIT PATH DRAW? A screen with text on it cannot say. Both failures below are failures:
  # the line ABSENT means the app never built a device chain at all (the state before a migration),
  # and the line with ok=false means a platform that ships Roboto and Noto Arabic resolved no face.
  # The line goes into taps.txt with the picture, so the number and the frame are one artefact.
  if [ "${RUU_REQUIRE_KITFACE:-false}" = "true" ]; then
    local kitline
    kitline=$(adb logcat -d -s ruu:I 2>/dev/null | grep -o 'kitface ok=[^ ]* chain=[^ ]* rtl=[^ ]* face=[^ ]* rtlface=[^ ]* px=[^ ]*' | tail -1)
    if [ -z "$kitline" ]; then
      echo "::error::$pkg printed no kitface line: it never built a device font chain, so the kit text path was not exercised" | tee -a "$SHOTS/taps.txt"
      return 1
    fi
    echo "kitface: $kitline" | tee -a "$SHOTS/taps.txt"
    case "$kitline" in
      *"ok=true"*) ;;
      *) echo "::error::$pkg resolved no device face ($kitline): this image ships faces, so a fallback here is a failed run" | tee -a "$SHOTS/taps.txt"
         return 1 ;;
    esac
  fi

  # AND DID IT PRINT ITS LINES? The picture above proves the app drew; it says nothing about what
  # the program printed, which for a console example is the whole of what it is for. The check runs
  # after the capture so the log it reads is the one the picture was taken against.
  if [ -n "${RUU_REQUIRE_LOG:-}" ]; then
    require_log "$pkg" || return 1
  fi
  # AND DID IT PRINT THE LINE THIS RUN IS ABOUT, without the exit status RUU_REQUIRE_LOG demands?
  # Same patterns, same "every one must match" rule, but for an app that draws and then runs until it
  # is killed: RUU_REQUIRE_LOG also asserts "program stopped: code 0", which such an app can never
  # satisfy, so using it here would fail every interactive app for the one thing it is not.
  if [ -n "${RUU_REQUIRE_LINE:-}" ]; then
    RUU_REQUIRE_LOG="$RUU_REQUIRE_LINE" require_log "$pkg" false || return 1
  fi
  # AND DOES IT KEEP DRAWING, OR DID IT DRAW ONCE AND STOP? The photograph above cannot answer that
  # and neither can any other stage in this file, so a run that asks for a soak holds the app up and
  # samples it. Last, so a soak never changes whether the assertions above pass.
  soak_app "$pkg" "$pid" || return 1
  return 0
}

if [ -n "${RUU_APP_PACKAGE:-}" ]; then emu_stage app app_stage; fi

cp -f "$SHOTS/kit-3-tapped.png" "$SHOTS/kit.png" 2>/dev/null || true
cp -f "$SHOTS/gpu-3-tapped.png" "$SHOTS/gpu.png" 2>/dev/null || true

ls -l "$SHOTS"
# A missing or tiny screenshot means the app never drew: say so loudly, but do not fail the
# step, because the artifact is still worth having.
for p in kit gpu image; do
  emu_wants "$p" || continue
  sz=$(stat -c %s "$SHOTS/$p.png" 2>/dev/null || echo 0)
  echo "$p.png: $sz bytes"
  if [ "$sz" -lt 10000 ]; then
    echo "::error::$p.png is empty or missing ($sz bytes): the app did not draw" | tee -a "$SHOTS/taps.txt"
    FAILED=1
  fi
done
# WHAT THIS RUN DID, in one place, before the exit status is decided. A stage line reading
# `emu_stage arabic arabic_stage` cannot fail the script by its own status; the failure is recorded
# here and this script exits 1 on it. That distinction used to live only in a comment beside a
# `|| true`, and a `|| true` that is load-bearing for later stages reads as "cannot fail".
# ---------------------------------------------------------------------------------------------
# THE LAST TWO THINGS THAT TALK TO THE DEVICE, BEFORE THE TEARDOWN THAT KILLS IT.
#
# Both used to be workflow steps AFTER this one, and this script's exit trap runs `adb emu kill`.
# So both ran against a machine that had already been switched off: on run 52043824607 the requested
# device script exited 2 saying adb was not pointed at a booted device, and the primaryCpuAbi step
# before it recorded nothing and said so. Neither could have measured anything, whatever the script
# or the app did, and a flag to keep the emulator alive would only move that to whoever remembered to
# set it. They run here instead, in the shell that owns the emulator, and the trap tears it down after
# them. The three-exit contract is unchanged: 0 PASS, 2 PRECONDITION, anything else RED.
ABI_OUT="${RUU_DEVICE_ABI_OUT:-/tmp/abi.txt}"
DEVICE_CODE=0
ABI_UNRECORDED=0
# WHICH PACKAGE'S ABI, and it is the one this run dispatches. This used to read dev.ruu.nogate out of
# out/nogate whatever the dispatch asked for, so a naql run could work perfectly and record some other
# app's ABI - and a reader takes that line as the app's. It reads RUU_DEVICE_PACKAGE now and says in
# the log which package and which APK it used.
ABI_PKG="${RUU_DEVICE_PACKAGE:-dev.ruu.nogate}"
if ! adb get-state >/dev/null 2>&1; then
  echo "emulator not reachable: primaryCpuAbi not recorded for $ABI_PKG" | tee -a "$ABI_OUT"
  ABI_UNRECORDED=1
else
  abilist=$(adb shell getprop ro.product.cpu.abilist 2>/dev/null | tr -d '\r')
  echo "abilist: $abilist" | tee "$ABI_OUT"
  echo "package: $ABI_PKG" | tee -a "$ABI_OUT"
  # The dispatched app is already installed by the app stage; read it where it stands rather than
  # installing a second copy over it.
  abi=$(adb shell dumpsys package "$ABI_PKG" 2>/dev/null | tr -d '\r' | awk -F= '/primaryCpuAbi=/{print $2; exit}')
  if [ -z "$abi" ]; then
    apk=$(find out/app out/nogate -maxdepth 1 -type f -name "*.apk" 2>/dev/null | sort | sed -n "1p")
    if [ -n "$apk" ] && adb install -r "$apk" >/tmp/abi-install.txt 2>&1; then
      echo "installed $apk to read its ABI" | tee -a "$ABI_OUT"
      abi=$(adb shell dumpsys package "$ABI_PKG" 2>/dev/null | tr -d '\r' | awk -F= '/primaryCpuAbi=/{print $2; exit}')
    else
      echo "note: no APK for $ABI_PKG installed and none found to install" | tee -a "$ABI_OUT"
      sed -n 1,20p /tmp/abi-install.txt 2>/dev/null || true
    fi
  fi
  if [ -z "$abi" ]; then
    # A GREEN THAT MEANS NOTHING is what this step used to be: it printed "not recorded" and exited 0.
    # It exits 2 now, the precondition state, and the job says so out loud.
    echo "::error::primaryCpuAbi was not recorded for $ABI_PKG, so this run proves nothing about which ABI the app ran as" | tee -a "$ABI_OUT"
    ABI_UNRECORDED=1
  else
    echo "primaryCpuAbi: $abi" | tee -a "$ABI_OUT"
    case "$abilist:$abi" in
      *x86_64*:x86_64) echo "the APK installed natively on x86_64" | tee -a "$ABI_OUT" ;;
      *) echo "::warning::primaryCpuAbi is '$abi' on an image whose abilist is '$abilist'" | tee -a "$ABI_OUT" ;;
    esac
  fi
fi

if [ -n "${RUU_DEVICE_SCRIPT:-}" ]; then
  DS_LOG="${RUU_DEVICE_OUT:-/tmp}/device-script.log"
  mkdir -p "$(dirname "$DS_LOG")"
  {
    echo "device_script: $RUU_DEVICE_SCRIPT"
    echo "package: ${RUU_DEVICE_PACKAGE:-<unset>}"
    echo "evidence: ${RUU_DEVICE_OUT:-<unset>}"
  } > "$DS_LOG"
  command -v node >/dev/null 2>&1 && echo "node: $(node --version)" >> "$DS_LOG" \
    || echo "::warning::node is not on PATH for the device script"
  bash "$RUU_DEVICE_SCRIPT" 2>&1 | tee -a "$DS_LOG"
  DEVICE_CODE=${PIPESTATUS[0]}
  echo "exit: $DEVICE_CODE" >> "$DS_LOG"
  echo "== device script"
  echo "   script: $RUU_DEVICE_SCRIPT"
  echo "   exit: $DEVICE_CODE"
  echo "   first line: $(sed -n 1p "$DS_LOG")"
  echo "   last line: $(tail -n 1 "$DS_LOG")"
fi

code=0
# WHY THE CODE IS WHAT IT IS, printed in the contract block below. The block used to print
# "stages failed: none" beside "exit code: 2" and left the reader to work out that the thing that
# failed was the ABI proof rather than a stage: on run 53002960819 that pair read as a contradiction,
# and the exit reason now says which of the four set the code.
reason="every stage that ran passed and the ABI proof was recorded"
if [ "$FAILED" != "0" ]; then code=1; reason="a stage failed: see stages failed above"
elif [ "$DEVICE_CODE" = "2" ]; then code=2; reason="the device script exited 2 (PRECONDITION)"
elif [ "$DEVICE_CODE" != "0" ]; then code=1; reason="the device script exited $DEVICE_CODE"
elif [ "$ABI_UNRECORDED" != "0" ]; then code=2; reason="the ABI proof was not recorded (PRECONDITION, not a failed stage)"
fi
echo ""
echo "== emu.sh contract"
echo "   EMU_ONLY: ${EMU_ONLY:-<unset: every stage runs>}"
echo "   stages run:${RAN_STAGES:- none}"
echo "   stages skipped:${SKIPPED_STAGES:- none}"
echo "   stages failed:${FAILED_STAGES:- none}"
echo "   device script:${RUU_DEVICE_SCRIPT:- none} (exit ${DEVICE_CODE:-n/a})"
if [ "${ABI_UNRECORDED:-0}" = "0" ]; then
  echo "   primaryCpuAbi: recorded for ${ABI_PKG:-<unset>}"
else
  echo "   primaryCpuAbi: NOT RECORDED for ${ABI_PKG:-<unset>}"
fi
echo "   exit code: $code"
echo "   exit reason: $reason"
echo "   a failed stage sets FAILED=1; an unrecorded primaryCpuAbi is a PRECONDITION and sets 2 with no stage failing; the job sees this code, and no stage is retried here"
echo "== end emu.sh contract"

if [ "$code" = "1" ]; then
  # A RED HERE IS NOT ALWAYS THE SCENE. The requested device script sets this exit too, and on run
  # 52546704337 the scene was fine while the script failed on its own checks: the annotation said
  # "the emulator run did not show the scene" about an app that had drawn everything. Name which.
  if [ "${DEVICE_CODE:-0}" != "0" ]; then
    echo "::error::the requested device script failed with exit $DEVICE_CODE, so this red is the script and not the scene; its log is ${DS_LOG:-the device-evidence artifact}" | tee -a "$SHOTS/taps.txt"
  else
    echo "::error::the emulator run did not show the scene; see $SHOTS/*-dump.txt" | tee -a "$SHOTS/taps.txt"
  fi
fi
exit "$code"
