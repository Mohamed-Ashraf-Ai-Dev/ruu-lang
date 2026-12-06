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
    # The crash buffer on its own, because the line above mixes it with main and a 200-line tail
    # after ninety seconds of main-buffer noise keeps only the noise: run 47666263483's dump had no
    # Fatal signal block for the app even though the app died to SIGABRT, and the handler already
    # restores SIG_DFL and re-raises, so the block exists somewhere the tail was not looking.
    echo "== crash buffer alone (no tail of main mixed in)"
    adb logcat -d -b crash -v threadtime 2>&1 | tail -120
    echo "== tombstones"
    adb root >/dev/null 2>&1 || true
    adb wait-for-device >/dev/null 2>&1 || true
    sleep 1
    echo "adbd uid: $(adb shell id -u 2>/dev/null | tr -d '\r') on $(adb shell getprop ro.build.flavor 2>/dev/null | tr -d '\r') / $(adb shell getprop ro.product.name 2>/dev/null | tr -d '\r')"
    adb shell "ls -l /data/tombstones" 2>&1 | tr -d '\r' | tail -6
    newest=$(adb shell "ls -t /data/tombstones 2>/dev/null | head -1" 2>/dev/null | tr -d '\r')
    if [ -n "$newest" ]; then
      echo "== newest tombstone: $newest"
      adb shell "cat /data/tombstones/$newest" 2>&1 | head -80
    fi
    # The same record's second home, readable without root on most images: when the file path is
    # unavailable this is where a tombstone goes, and the dump and the assertion read the same place
    # so the two cannot disagree about whether one exists.
    echo "== dumpsys dropbox --print SYSTEM_TOMBSTONE (newest records last)"
    adb shell "dumpsys dropbox --print SYSTEM_TOMBSTONE" 2>&1 | tr -d '\r' | tail -60
    echo "== the app's own files"
    # Every file, not the two this used to name. A native crash leaves crash.txt and crashlog.txt
    # in the app's directory, and this dump listed both and printed neither, so a dump of a crashed
    # app said only that main had been entered. The per-shot file dump below already cats them all.
    adb shell "run-as $pkg sh -c 'ls -l files; for f in files/*; do echo \"== \$f\"; cat \"\$f\"; echo; done'" 2>&1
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
  # The workflow builds dev.ruu.image-debug.apk from examples/android-image. This globbed
  # out/*img0*.apk, the package that example used to have, so it matched nothing, the stage
  # reported that it never ran, and the run failed on an empty image.png.
  apk=$(ls out/*.image-debug.apk 2>/dev/null | head -1)
  if [ -z "$apk" ]; then
    echo "::error::no android-image APK in out/ (looked for out/*.image-debug.apk): the image stage did not run" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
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
  apk=$(ls out/*snd0*.apk 2>/dev/null | head -1)
  if [ -z "$apk" ]; then
    echo "::error::no android-sound APK in out/: the sound stage did not run" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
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

# THE GAME, ON THE DEVICE. The artifact comes from the GPU lane and is not built from this tree, so
# it lives in tests/fixtures pinned by sha256: an APK that changed under us would make every number
# below describe a different program. The fixture is meant to disappear when that source lands in
# the tree, and until then it is the only app here whose code is not in this checkout.
#
# It collects evidence rather than asserting strings it has never seen: the screenshot, the swap
# counter and every sfx line the app printed. The one assertion is that a frame reached the screen,
# because a black rectangle is the failure this stage exists to catch.
game_stage() {
  local apk="tests/fixtures/ruugame-0.6.0-x86_64-release.apk"
  local want="27c1fb075cc5846f8bfc497af97d7b22b70aefbe78682b36039fb0af8d5bfcd3"
  if [ ! -f "$apk" ]; then
    echo "::warning::no game APK at $apk: the game render stage did not run, so the emulator rendering this game is UNPROVEN" | tee -a "$SHOTS/taps.txt"
    return 0
  fi
  local got
  got=$(sha256sum "$apk" 2>/dev/null | awk '{print $1}')
  if [ "$got" != "$want" ]; then
    echo "::error::the game fixture is not the artifact this stage was written for (want $want, got $got): refusing to install it" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  {
    echo "== game: $apk"
    echo "sha256 $got"
  } | tee "$SHOTS/game.txt"
  adb uninstall dev.ruu.game >/dev/null 2>&1 || true
  if ! adb install -r "$apk" >>"$SHOTS/game.txt" 2>&1; then
    echo "::error::the game APK did not install on this image; see $SHOTS/game.txt" | tee -a "$SHOTS/taps.txt"
    dump_state dev.ruu.game game-fail
    FAILED=1
    return 1
  fi
  launch dev.ruu.game
  if wait_for_log dev.ruu.game "gfx swap #1|mark frame 1" 180; then
    echo "the game reported a presented frame" | tee -a "$SHOTS/game.txt"
  else
    echo "::warning::the game never reported a swap within 180s; the screenshot below is what was on screen" | tee -a "$SHOTS/game.txt"
  fi
  shoot dev.ruu.game game-1 0
  sleep 15
  shoot dev.ruu.game game-2-late 0
  {
    echo "== game logcat (ruu)"
    adb logcat -d -s ruu:I 2>&1 | tail -150
    echo "== game sfx and swap lines"
    adb logcat -d -s ruu:I 2>&1 | grep -iE "sfx|catch|miss|loop|freed|swap|texture|score|lives" | tail -40
  } > "$SHOTS/game-log.txt" 2>&1 || true
  # The pool the game reports through. These strings are the binary's own, read from
  # lib/x86_64/libprogram.so rather than guessed: "catch: catch score=" and "catch: miss score="
  # are the two triggers and " miss_pool=" carries the pool state. A run where neither appears
  # played the sounds without saying so, which is the thing worth failing on.
  local nc nm
  nc=$(grep -c "catch: catch score=" "$SHOTS/game-log.txt" 2>/dev/null || true)
  nm=$(grep -c "catch: miss score=" "$SHOTS/game-log.txt" 2>/dev/null || true)
  nc=${nc:-0}
  nm=${nm:-0}
  echo "catches=$nc misses=$nm" | tee -a "$SHOTS/game.txt"
  grep -E " miss_pool=| lives=" "$SHOTS/game-log.txt" | tail -3 | tee -a "$SHOTS/game.txt" || true
  if [ "$nc" -lt 1 ] || [ "$nm" -lt 1 ]; then
    echo "::error::the game fired no catch or no miss sfx (catches=$nc misses=$nm): the pool or its triggers did not run" | tee -a "$SHOTS/taps.txt"
    FAILED=1
  fi
  # The capture, retried, and then judged as a capture and not as the product. Run 47666263483 wrote
  # a 0-byte game.png while the same logcat held "gfx swap #400: 1080x2123 px4x4 nonblack=64" and the
  # game's own catches and misses, and this stage reported that as "the game did not draw": a claim
  # about the product derived from a failure to look. A two-state harness has to report "could not
  # observe" as "failed", so the third verdict says what actually happened.
  local sz=0 i=0 tries=0 swaps
  while [ "$i" -lt 5 ]; do
    tries=$((tries+1))
    adb exec-out screencap -p > "$SHOTS/game.png" 2>/dev/null || true
    sz=$(stat -c %s "$SHOTS/game.png" 2>/dev/null || echo 0)
    [ "${sz:-0}" -ge 10000 ] && break
    sleep 2; i=$((i+1))
  done
  swaps=$(grep -c "gfx swap" "$SHOTS/game-log.txt" 2>/dev/null || true)
  swaps=${swaps:-0}
  echo "game.png: $sz bytes after $tries attempts, $swaps presented frames in the log" | tee -a "$SHOTS/game.txt"
  if [ "${sz:-0}" -lt 10000 ]; then
    if [ "$swaps" -ge 1 ]; then
      echo "::error::INCONCLUSIVE game capture: the log shows $swaps presented frames ($(grep -m1 'gfx swap' "$SHOTS/game-log.txt" 2>/dev/null | tr -d '\r')) and every screencap came back empty ($sz bytes). The picture is missing; the drawing is not. Nothing here says the game failed to draw." | tee -a "$SHOTS/taps.txt"
    else
      echo "::error::INCONCLUSIVE game capture: no frame was presented and no screenshot came back ($sz bytes after $tries attempts), so the game's drawing is unobserved rather than failed" | tee -a "$SHOTS/taps.txt"
    fi
    dump_state dev.ruu.game game-fail
    FAILED=1
  fi
  adb shell am force-stop dev.ruu.game >/dev/null 2>&1 || true
}

# THE NATIVE SHAPER, ON THE DEVICE. Until the x86_64 text stack existed there was no way to build a
# program that names text:: for this image, so text:: shaping had never run on an Android device at
# all. The probe compiles its font into the binary, so nothing here can be a missing file: the six
# lines it prints are either the host's own numbers or a real difference in the shaper, and the
# comparison is a diff rather than a judgement.
shapeprobe_stage() {
  local apk="tests/fixtures/shapeprobe-release.apk"
  local want="6ffe116a0b66d671e5ef247d7d16febe0d51d7ee80755a7366fdaa6e057d043f"
  if [ ! -f "$apk" ]; then
    echo "::warning::no shaper probe APK at $apk: text:: shaping on a device is UNPROVEN" | tee -a "$SHOTS/taps.txt"
    return 0
  fi
  local got_sha
  got_sha=$(sha256sum "$apk" 2>/dev/null | awk '{print $1}')
  if [ "$got_sha" != "$want" ]; then
    echo "::error::the shaper probe fixture is not the artifact this stage was written for (want $want, got $got_sha)" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  local expected
  expected="font_load true
glyphs 4168
run_len 4
rtl 1
clusters 6 4 2 0
width 109.5 px"
  adb uninstall dev.ruu.shapeprobe >/dev/null 2>&1 || true
  if ! adb install -r "$apk" >"$SHOTS/shapeprobe.txt" 2>&1; then
    echo "::error::the shaper probe did not install on this image; see $SHOTS/shapeprobe.txt" | tee -a "$SHOTS/taps.txt"
    dump_state dev.ruu.shapeprobe shapeprobe-fail
    FAILED=1
    return 1
  fi
  launch dev.ruu.shapeprobe
  local i seen
  i=0
  seen=""
  while [ "$i" -lt 90 ]; do
    seen=$(adb logcat -d -s ruu:I 2>/dev/null | sed -n 's/.*ruu *: //p' | grep -E '^(font_load|glyphs|run_len|rtl|clusters|width) ' | head -6)
    if printf '%s\n' "$seen" | grep -q '^clusters '; then break; fi
    sleep 2
    i=$((i + 2))
  done
  {
    echo "== shapeprobe, six lines from the device"
    printf '%s\n' "$seen"
  } | tee -a "$SHOTS/shapeprobe.txt"
  if [ "$seen" != "$expected" ]; then
    echo "::error::the shaper probe answered differently on the device than on the host" | tee -a "$SHOTS/taps.txt"
    printf 'want:\n%s\ngot:\n%s\n' "$expected" "$seen" > "$SHOTS/shapeprobe-diff.txt"
    cat "$SHOTS/shapeprobe-diff.txt" | tee -a "$SHOTS/taps.txt"
    adb logcat -d -s ruu:I 2>/dev/null | tail -60 >> "$SHOTS/shapeprobe.txt"
    dump_state dev.ruu.shapeprobe shapeprobe-fail
    FAILED=1
  else
    echo "the shaper probe matched the host on every line" | tee -a "$SHOTS/taps.txt"
  fi
  adb shell am force-stop dev.ruu.shapeprobe >/dev/null 2>&1 || true
}

image_stage
sound_stage
game_stage
shapeprobe_stage

# SQLite round trip on the device. The Android archive is compiled freestanding against a
# hand-written bionic ABI shim, and a wrong struct stat layout there once made every fstat()
# report size zero, which sqlite answered as SQLITE_CORRUPT 11 on a real phone while the same
# program passed on the host. Only a real fstat() against bionic proves the archive, so this
# stage runs the round trip on the device and fails the run unless it prints the PASS line.
# WHERE THE SQLITE DEMO DIES. The roundtrip program aborts before it prints anything, so its own
# FAIL lines cannot say which call did it. This opens the database, closes it and stops: if it
# aborts, the open path is the bug and the fix is in one place; if it passes, the abort is further in
# and the roundtrip program is the one to read. One run answers it instead of one theory.
# An abort that certainly happened must leave evidence this harness can see. The sqlite open probe
# aborts deterministically, so it is the positive control for the whole crash path.
#
# THREE WITNESSES, KEPT APART, because they prove different things and go missing for different
# reasons:
#   1. "Fatal signal 6" for the process IN THE CRASH BUFFER. This is the kernel's own report, needs no
#      root, no tombstone file and no debuggerd write, and is the cheap proof that the handler
#      restored the default disposition and re-raised.
#   2. A TOMBSTONE FILE in /data/tombstones. This proves debuggerd additionally ran and wrote to the
#      file path.
#   3. A SYSTEM_TOMBSTONE RECORD in dropbox. This is where the same record lands when the file path
#      is unavailable, and it is readable without root on most images.
# Only all three absent says the re-raise did not happen. Witness 1 with no tombstone file says
# something about tombstone WRITING on the image, which is not the handler's fault, and the sentence
# says exactly that instead of blaming the handler. Folding the three into one verdict is how a
# fact about the image gets read as a product defect.
tombstone_check() { # tombstone_check <what certainly aborted> <package>
  local what=$1 pkg=$2 short uid image flavor crash tied list drop
  local crash_seen=0 file_seen=0 drop_seen=0 denied=0 main_seen=0
  local sig code addr abort_msg evidence mainbuf app_pid main_fatal tied_main evidence_main
  # /data/tombstones needs root; an emulator without Play services grants it. A playstore image
  # refuses, and then the image is what to name rather than recording "refused" as though the
  # tombstone did not exist. Root is not the only route: the crash buffer needs none.
  adb root >/dev/null 2>&1 || true
  adb wait-for-device >/dev/null 2>&1 || true
  sleep 1
  uid=$(adb shell id -u 2>/dev/null | tr -d '\r')
  image=$(adb shell getprop ro.build.flavor 2>/dev/null | tr -d '\r')
  flavor=$(adb shell getprop ro.product.name 2>/dev/null | tr -d '\r')
  # Linux truncates a task name to 15 characters, and the fatal line prints the truncated name in
  # parentheses, so the package is matched by that prefix as well as in full: matching the full
  # package alone would find nothing forever and report it as "no crash", which is the same shape as
  # the filestat matcher that could never match a logcat-prefixed line.
  short=$(printf '%s' "$pkg" | cut -c1-15)
  crash=$(adb logcat -d -b crash -v brief 2>/dev/null | tr -d '\r')
  tied=$(printf '%s\n' "$crash" | grep -F 'Fatal signal' | grep -F "$short" | tail -3)
  # The main buffer too, because on this image the crash buffer can be empty while libc's own
  # re-raise line sits in main: a check that read the crash buffer alone said the abort was "not
  # visible to this harness at all" while the same run's main buffer carried the line. That line
  # names no package, only a pid, so it is tied by pid - and the pid comes from the app's own tag,
  # because launch() clears the buffers and the first ruu-tagged line in them is this process.
  mainbuf=$(adb logcat -d -b main -v brief 2>/dev/null | tr -d '\r')
  app_pid=$(printf '%s\n' "$mainbuf" | sed -n 's/^[A-Z]\/ruu *( *\([0-9][0-9]*\)).*/\1/p' | head -1)
  # libc's re-raise line is not a "Fatal signal" line and names no package, so witness 1 cannot see
  # it however plainly it is there: it lives in the crash buffer on this image, and the pid is the
  # only thing tying it to this process. Both buffers are read, because which one keeps it is the
  # platform's choice and not something to assume.
  libc_lines=$(printf '%s\n%s\n' "$crash" "$mainbuf" | grep -E '^F/libc *\(' | tail -8)
  tied_main=""
  if [ -n "$app_pid" ]; then
    tied_main=$(printf '%s\n' "$libc_lines" | grep -E "^F/libc *\( *$app_pid\)" | tail -3)
  fi
  list=$(adb shell "ls -l /data/tombstones" 2>&1 | tr -d '\r')
  drop=$(adb shell "dumpsys dropbox --print SYSTEM_TOMBSTONE 2>&1 | grep -F '$short' | tail -5" 2>/dev/null | tr -d '\r')
  {
    echo "== tombstone check for: $what ($pkg)"
    echo "adbd uid: ${uid:-unknown} image: ${image:-unknown} ($flavor)"
    echo "-- witness 1, crash buffer fatal signal lines naming $short:"
    printf '%s\n' "${tied:-  (none)}"
    echo "-- crash buffer, every fatal signal line (to show whether it is there but untied):"
    printf '%s\n' "$(printf '%s\n' "$crash" | grep -F 'Fatal signal' | tail -6)"
    echo "-- witness 2, /data/tombstones:"
    printf '%s\n' "$list"
    echo "-- witness 3, dumpsys dropbox --print SYSTEM_TOMBSTONE lines naming $short:"
    printf '%s\n' "${drop:-  (none)}"
    echo "-- witness 4, libc re-raise lines (crash and main buffers) for the app's pid ${app_pid:-unknown}:"
    printf '%s\n' "${tied_main:-  (none)}"
  } | tee -a "$SHOTS/tombstones.txt"
  [ -n "$tied" ] && crash_seen=1
  case "$list" in *tombstone_0*) file_seen=1 ;; esac
  case "$list" in *[Pp]ermission\ denied*) denied=1 ;; esac
  [ -n "$drop" ] && drop_seen=1
  [ -n "$tied_main" ] && main_seen=1
  # The one piece of platform evidence a missing tombstone leaves. The libc fatal line carries the
  # signal and the code; the same block carries the fault address for a memory fault and the abort
  # message for an abort. Printed with the verdict, because the alternative is a reader who has to
  # open a log to find out what happened - and a file nobody opens is the same as a file we never
  # wrote.
  sig=$(printf '%s\n' "$tied" | grep -o 'Fatal signal [0-9]* ([A-Z0-9_]*)' | head -1)
  code=$(printf '%s\n' "$tied" | grep -o 'code -\?[0-9]* ([A-Z0-9_]*)' | head -1)
  addr=$(printf '%s\n' "$crash" | grep -o 'fault addr 0x[0-9a-f]*' | head -1)
  abort_msg=$(printf '%s\n' "$crash" | grep -m1 'Abort message' | sed 's/.*Abort message: *//' | cut -c1-160)
  evidence_main=$(printf '%s\n' "$tied_main" | grep -o 'signal [0-9][0-9]*' | head -1)
  evidence_main=${evidence_main:-libc re-raise, unparsed}
  evidence=${sig:-Fatal signal, unparsed}
  if [ -n "$code" ]; then evidence="$evidence, $code"; fi
  if [ -n "$addr" ]; then evidence="$evidence, $addr"; fi
  if [ -n "$abort_msg" ]; then evidence="$evidence, abort message $abort_msg"; fi
  if [ "$crash_seen" = 1 ]; then
    if [ "$file_seen" = 1 ]; then
      echo "tombstone check: $what aborted, the crash buffer carries the kernel's fatal signal for $pkg, and /data/tombstones holds a tombstone (uid ${uid:-unknown} on '${image:-unknown}')" | tee -a "$SHOTS/taps.txt"
    elif [ "$drop_seen" = 1 ]; then
      echo "tombstone check: $what aborted, the crash buffer carries the kernel's fatal signal for $pkg, and there is no tombstone file (uid ${uid:-unknown} on '${image:-unknown}') - the record is in dropbox SYSTEM_TOMBSTONE instead, which is where this image puts it" | tee -a "$SHOTS/taps.txt"
    else
      echo "::warning::tombstone check: $what aborted and the crash buffer carries the kernel's fatal signal for $pkg ($evidence), so the handler did restore the default disposition and re-raise; no tombstone file and no dropbox record exist (uid ${uid:-unknown} on '${image:-unknown}'), so the platform kept no tombstone of this crash and the line above is the only record of it - a fact about tombstone writing on this image, not a failure of the re-raise" | tee -a "$SHOTS/taps.txt"
    fi
    return 0
  fi
  if [ "$file_seen" = 1 ] || [ "$drop_seen" = 1 ]; then
    echo "::warning::tombstone check: INCONCLUSIVE for this abort - $what aborted and a tombstone exists (file: $file_seen, dropbox: $drop_seen) but no crash-buffer line names $pkg, so this run proves nothing about the re-raise" | tee -a "$SHOTS/taps.txt"
    return 0
  fi
  if [ "$main_seen" = 1 ]; then
    echo "::warning::tombstone check: $what aborted and libc's own re-raise line is in the crash or main buffer for pid $app_pid, the pid this package ran as ($evidence_main), so the handler did restore the default disposition and re-raise; the crash buffer names no fatal signal for $pkg, and no tombstone file and no dropbox record exist (uid ${uid:-unknown} on '${image:-unknown}'), so the platform kept no tombstone of this crash and the main-buffer line above is the only record of it - a fact about tombstone writing on this image, not a failure of the re-raise" | tee -a "$SHOTS/taps.txt"
    return 0
  fi
  if [ "$denied" = 1 ]; then
    echo "::error::tombstone check: $what aborted and nothing shows it - no crash-buffer fatal signal for $pkg, /data/tombstones refused as uid ${uid:-unknown} on image '${image:-unknown}', and no dropbox record - a permission finding, not an absent tombstone" | tee -a "$SHOTS/taps.txt"
  else
    if [ -n "$app_pid" ]; then
      echo "::error::tombstone check: $what aborted and nothing shows it - no crash-buffer fatal signal for $pkg, no libc re-raise line in either buffer for pid $app_pid (the pid this package ran as), no tombstone file, no dropbox record (uid ${uid:-unknown} on '${image:-unknown}'), so the re-raise is not visible to this harness at all" | tee -a "$SHOTS/taps.txt"
    else
      echo "::error::tombstone check: $what aborted and nothing shows it - no crash-buffer fatal signal for $pkg, no tombstone file, no dropbox record, and the libc re-raise could not be tied to this process at all (no ruu-tagged line, so its pid is unknown) (uid ${uid:-unknown} on '${image:-unknown}')" | tee -a "$SHOTS/taps.txt"
    fi
  fi
  return 1
}

sqlite_open_stage() {
  local apk seen
  apk=$(ls out/*sqliteopen*.apk 2>/dev/null | head -1)
  if [ -z "$apk" ] && command -v node >/dev/null 2>&1; then
    echo "== build the sqlite open probe" | tee -a "$SHOTS/taps.txt"
    # --cap=env because the probe reads GFX_DIR to print the absolute path it is about to open, and
    # os::env traps with os::denied when the capability is not granted: without it the diagnostic
    # itself would abort the program and look like the crash it was added to explain.
    node bin/ruu.js build android tests/sqlite/open.ruu --package=dev.ruu.sqliteopen \
      --name="Ruu SQLite Open" --version-code=1 --cap=env --out=out >>"$SHOTS/sqlite-open-build.txt" 2>&1 || true
    apk=$(ls out/*sqliteopen*.apk 2>/dev/null | head -1)
  fi
  if [ -z "$apk" ]; then
    echo "::warning::no sqlite open probe APK and it could not be built, so where the demo aborts stays unknown" | tee -a "$SHOTS/taps.txt"
    return 0
  fi
  install_strict "$apk" dev.ruu.sqliteopen || return 0
  # The absolute files directory from the harness side too, so the path the program prints has a
  # witness outside the program: if the probe aborts before its own line, this line still says
  # where it was running.
  echo "== files dir before the probe" | tee -a "$SHOTS/sqlite-open.txt"
  adb shell "run-as dev.ruu.sqliteopen pwd" 2>&1 | tr -d '\r' | tee -a "$SHOTS/sqlite-open.txt"
  adb shell "run-as dev.ruu.sqliteopen ls -l files" 2>&1 | tr -d '\r' | tee -a "$SHOTS/sqlite-open.txt"
  launch dev.ruu.sqliteopen program
  if wait_for_log dev.ruu.sqliteopen "sqlite open probe (PASS|FAIL)" 45; then
    seen=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'sqlite open probe' | tail -5)
    case "$seen" in
      *"sqlite open probe PASS"*) echo "sqlite open probe: open and close work on the device, so the demo's abort is after the open" | tee -a "$SHOTS/taps.txt" ;;
      *) echo "::error::sqlite open probe reported a failure: $(printf '%s' "$seen" | tr '\n' ' ')" | tee -a "$SHOTS/taps.txt" ;;
    esac
  else
    echo "::error::INCONCLUSIVE sqlite open probe: it printed no verdict in 45 s, so the abort is at or before sqlite::open and the demo's own lines can never appear" | tee -a "$SHOTS/taps.txt"
    dump_state dev.ruu.sqliteopen sqlite-open-fail
    # This abort is the positive control for the crash path: it happened, certainly, so a tombstone
    # for it must be visible. If it is not, the dump is blind and the next mystery crash stays one.
    tombstone_check "the sqlite open probe's SIGABRT" dev.ruu.sqliteopen || FAILED=1
  fi
  adb shell am force-stop dev.ruu.sqliteopen >/dev/null 2>&1 || true
}

sqlite_stage() {
  local apk
  # Not *sqlite*.apk: the open probe's APK matches that too, and installing the probe here would
  # report the roundtrip demo's verdict from a program that never does a roundtrip.
  apk=$(ls out/*sqlite*.apk 2>/dev/null | grep -v sqliteopen | head -1)
  if [ -z "$apk" ] && command -v node >/dev/null 2>&1; then
    echo "== build the sqlite demo" | tee -a "$SHOTS/taps.txt"
    # --cap=env: the demo prints the path it is about to open by reading GFX_DIR, and os::env traps
    # with os::denied without the grant.
    node bin/ruu.js build android tests/sqlite/roundtrip.ruu --package=dev.ruu.sqlite \
      --name="Ruu SQLite" --version-code=1 --cap=env --out=out >>"$SHOTS/sqlite-build.txt" 2>&1 || true
    apk=$(ls out/*sqlite*.apk 2>/dev/null | head -1)
  fi
  if [ -z "$apk" ]; then
    echo "::error::no sqlite APK in out/ and it could not be built: the device sqlite check did not run" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  install_strict "$apk" dev.ruu.sqlite
  # The db file's state before the run, so "empty" is this run's doing and not last run's: an empty
  # file that was already there says nothing about where the abort happened.
  echo "== db state before" | tee -a "$SHOTS/sqlite.txt"
  adb shell "run-as dev.ruu.sqlite pwd" 2>&1 | tr -d '\r' | tee -a "$SHOTS/sqlite.txt"
  adb shell "run-as dev.ruu.sqlite ls -l files" 2>&1 | tr -d '\r' | tee -a "$SHOTS/sqlite.txt"
  adb shell "run-as dev.ruu.sqlite ls -l files/ruu-roundtrip.db" 2>&1 | tr -d '\r' | tee -a "$SHOTS/sqlite.txt"
  launch dev.ruu.sqlite program
  if wait_for_log dev.ruu.sqlite "sqlite roundtrip(-abs)? PASS" 90; then
    echo "sqlite: write-then-read-back PASS on the device" | tee -a "$SHOTS/taps.txt"
    # A green run keeps its payload too: the marker alone does not say how many rows came back,
    # and the payload is what shows a wrong fstat or a short read after the fact.
    adb logcat -d -s ruu:I 2>/dev/null | grep -F 'sqlite roundtrip' | tail -20 | tee -a "$SHOTS/taps.txt"
  else
    echo "::error::sqlite round trip did not report PASS on the device" | tee -a "$SHOTS/taps.txt"
    echo "== db state after" | tee -a "$SHOTS/sqlite.txt"
    adb shell "run-as dev.ruu.sqlite ls -l files/ruu-roundtrip.db" 2>&1 | tr -d '\r' | tee -a "$SHOTS/sqlite.txt"
    dump_state dev.ruu.sqlite sqlite-fail
    FAILED=1
    return 1
  fi
  adb shell am force-stop dev.ruu.sqlite >/dev/null 2>&1 || true
}

sqlite_open_stage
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

# FILE SYSTEM ANSWERS, ON THE DEVICE. fontprobe reported /system/fonts/Roboto-Regular.ttf as
# exists=true is_file=false with the right size, and a regular file answering is_file false is the
# runtime being wrong about the file system rather than a font problem. tools/filestat-run.sh is
# the whole check - a file the program creates, a system file, a missing path and a directory - so
# the CI script can call the same file and there is one implementation.
filestat_stage() {
  SHOTS="$SHOTS" bash tools/filestat-run.sh
  local st=$?
  if [ "$st" -ne 0 ]; then
    dump_state dev.ruu.filestat filestat-fail
    FAILED=1
  fi
  return "$st"
}

filestat_stage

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
  gapk=$(ls out/*"${pkg##*.}"*.apk 2>/dev/null | head -1)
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

alarm_stage

# THE INSTALLED APP'S ABI, BEFORE THE TEARDOWN. This used to be the workflow's next step, and the
# trap above kills the emulator when this script exits, so that step only ever printed "emulator
# not reachable" and the check has never once run. A step that destroys the resource the next step
# needs is ordered so the check cannot happen; recording it here, while the device is alive, is the
# fix, and the workflow step now reads this file instead of asking adb.
# STARTUP, MEASURED ON THIS RUN'S OWN APK.
#
# `am start -W` reports the activity manager's own timing, which is the number a user feels - process
# start to the first frame the system waits for - rather than a stopwatch around adb, which would
# measure the harness. Cold is a fresh process after a force-stop; warm is a launch with the process
# still alive behind the home screen. Both are reported, because a single "startup time" that does not
# say which one it is cannot be compared to anything.
#
# THE NUMBER IS PRINTED NEXT TO THE APK'S SHA256. A start time without the artifact it belongs to is
# compared to the wrong build within a week.
#
# Everything here is emulator-confirmed and says so in the artifact: an x86_64 image under KVM with
# SwiftShader is not a phone, and these numbers must never be quoted as device numbers.
startup_stage() {
  local apk pkg sha i t cold warm cmin wmin
  apk=$(ls out/nogate/*.apk 2>/dev/null | head -1)
  pkg=dev.ruu.nogate
  if [ -z "$apk" ]; then
    echo "::error::no out/nogate APK to measure startup on" | tee -a "$SHOTS/startup.txt"
    FAILED=1
    return 1
  fi
  sha=$(shasum -a 256 "$apk" | cut -d' ' -f1)
  {
    echo "== startup: $apk"
    echo "apk sha256: $sha"
    echo "image: $(adb shell getprop ro.build.flavor 2>/dev/null | tr -d '\r') api $(adb shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r') $(adb shell getprop ro.product.cpu.abilist 2>/dev/null | tr -d '\r')"
    echo "method: adb shell am start -W, TotalTime in ms, three runs each, minimum reported"
  } | tee -a "$SHOTS/startup.txt"
  if ! adb install -r -t "$apk" >>"$SHOTS/startup.txt" 2>&1; then
    echo "::error::the startup APK did not install; see $SHOTS/startup.txt" | tee -a "$SHOTS/taps.txt"
    FAILED=1
    return 1
  fi
  # One throwaway launch first: the first start after an install reads the APK and the native library
  # from a cold page cache, and reporting that as the cold start would be reporting the install.
  adb shell am force-stop "$pkg" >/dev/null 2>&1
  adb shell am start -W -n "$pkg/dev.ruu.app0.MainActivity" >/dev/null 2>&1
  sleep 2
  cold=""
  for i in 1 2 3; do
    adb shell am force-stop "$pkg" >/dev/null 2>&1
    sleep 1
    t=$(adb shell am start -W -n "$pkg/dev.ruu.app0.MainActivity" 2>&1 | tr -d '\r' | sed -n 's/^TotalTime: *//p' | head -1)
    echo "cold run $i: ${t:-no TotalTime} ms" | tee -a "$SHOTS/startup.txt"
    [ -n "$t" ] && cold="$cold $t"
  done
  # Warm: leave the process alive, go home, come back to it.
  adb shell am start -W -n "$pkg/dev.ruu.app0.MainActivity" >/dev/null 2>&1
  sleep 2
  warm=""
  for i in 1 2 3; do
    adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1
    sleep 2
    t=$(adb shell am start -W -n "$pkg/dev.ruu.app0.MainActivity" 2>&1 | tr -d '\r' | sed -n 's/^TotalTime: *//p' | head -1)
    echo "warm run $i: ${t:-no TotalTime} ms" | tee -a "$SHOTS/startup.txt"
    [ -n "$t" ] && warm="$warm $t"
  done
  cmin=$(printf '%s\n' $cold | sort -n | head -1)
  wmin=$(printf '%s\n' $warm | sort -n | head -1)
  if [ -n "$cmin" ] && [ -n "$wmin" ]; then
    echo "startup on this emulator: cold min ${cmin} ms, warm min ${wmin} ms, apk sha256 $sha" | tee -a "$SHOTS/startup.txt"
  else
    echo "::error::startup: am start -W never reported TotalTime, so there is no number to report for apk $sha" | tee -a "$SHOTS/startup.txt"
    FAILED=1
  fi
  adb shell am force-stop "$pkg" >/dev/null 2>&1
}

abi_stage() {
  local apk abilist abi
  abilist=$(adb shell getprop ro.product.cpu.abilist 2>/dev/null | tr -d '\r')
  echo "abilist: $abilist" | tee "$SHOTS/abi.txt"
  apk=$(ls out/nogate/*.apk 2>/dev/null | head -1)
  if [ -z "$apk" ]; then
    echo "::error::no out/nogate APK to check the installed ABI with" | tee -a "$SHOTS/abi.txt"
    FAILED=1
    return 1
  fi
  if ! adb install -r "$apk" >"$SHOTS/abi-install.txt" 2>&1; then
    echo "::error::the ABI check APK did not install on this image; see $SHOTS/abi-install.txt" | tee -a "$SHOTS/abi.txt"
    FAILED=1
    return 1
  fi
  abi=$(adb shell dumpsys package dev.ruu.nogate 2>/dev/null | tr -d '\r' | awk -F= '/primaryCpuAbi=/{print $2; exit}')
  echo "primaryCpuAbi: $abi" | tee -a "$SHOTS/abi.txt"
  case "$abilist:$abi" in
    *x86_64*:x86_64) echo "the APK installed natively on x86_64" | tee -a "$SHOTS/abi.txt" ;;
    *) echo "::warning::primaryCpuAbi is '$abi' on an image whose abilist is '$abilist'" | tee -a "$SHOTS/abi.txt" ;;
  esac
  adb uninstall dev.ruu.nogate >/dev/null 2>&1 || true
}

# Startup first, then the ABI check, which installs its own copy of the same APK and uninstalls it.
startup_stage
abi_stage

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
