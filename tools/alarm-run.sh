#!/bin/bash
# Alarms, wake lock and vibration, on a device or an emulator.
#
# What this proves, and why each step is here:
#   0. the delivery fallbacks really run: with the notification switched off the app is still
#      started, and with both switched off the ringtone still plays. A fallback nobody exercises is
#      a comment, and on API 34+ a full-screen intent can be refused outright;
#   1. an alarm set through channel:: reports whether it is exact or inexact, and never pretends;
#   2. it fires while the app is closed - the process is gone, so nothing the activity set up can
#      be what rings it;
#   3. the notification is really posted, read back from the system's own notification service;
#   4. a restart does not lose it: the boot receiver re-arms what was stored, the store still lists
#      the alarm, and an alarm set after the restart still fires.
#
# Step 4 is the one that matters: a phone that reboots loses every pending alarm, and an alarm that
# quietly stops is worse than no alarm at all.
#
# It exits non-zero with a named reason on the first failed step and writes its log to
# $SHOTS/alarm.txt. Needs adb on PATH (or ANDROID_HOME/ANDROID_SDK_ROOT) and node plus the repo
# root when the APK has to be built.
#
# What it proves is emulator-confirmed or device-confirmed depending on where it ran, never both.
set -uo pipefail

SHOTS=${SHOTS:-shots}
mkdir -p "$SHOTS"
LOG="$SHOTS/alarm.txt"
PKG=dev.ruu.alarm
A_FIRE_WAIT=200      # seconds to wait for the 2-minute alarm, with slack for a slow emulator
BOOT_WAIT=240        # seconds for the device to come back after `adb reboot`
C_FIRE_WAIT=200      # seconds for the post-restart alarm

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
export PATH="${ANDROID_HOME:-/usr/local/lib/android/sdk}/platform-tools:$PATH"

say() { echo "$@" | tee -a "$LOG"; }
fail() { say "::error::$*"; exit 1; }
hash_file() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }

# --- the camera verdict, one classifier for every outcome --------------------
# The stage and its self-test both call camera_verdict, so the two cannot drift: the self-test
# feeds each outcome through the same function and requires the verdict word. PASS is the only
# pass. UNPROVEN is the environment declining to answer and is never counted as one. FAIL names
# what did not happen.
CAM_BACK=${EMU_CAMERA_BACK:-unset}
CAM_VERDICT=not_run

# jpeg_dims <file> : WxH from the JPEG's own SOF segment, or "none".
jpeg_dims() {
  od -An -v -tu1 "$1" 2>/dev/null | awk '
    { for (i = 1; i <= NF; i++) b[n++] = $i }
    END {
      for (i = 0; i + 8 < n; i++) {
        if (b[i] != 255) continue;
        m = b[i + 1];
        if (m == 192 || m == 193 || m == 194 || m == 195 || m == 197 || m == 198 || m == 199 ||
            m == 201 || m == 202 || m == 203 || m == 205 || m == 206 || m == 207) {
          print (b[i + 7] * 256 + b[i + 8]) "x" (b[i + 5] * 256 + b[i + 6]);
          exit;
        }
      }
      print "none";
    }'
}

# cam_file_check <path> <bytes> : ok:<WxH> | missing | size_mismatch:<n> | not_jpeg | small:<WxH>
# | unreadable. The path is inside the app's own files directory, so it is read through run-as,
# and pulled with exec-out, which does not translate the bytes.
cam_file_check() {
  local p=$1 want=$2 got first dims w h out="$SHOTS/camera-shot.jpg"
  got=$(adb shell "run-as $PKG stat -c %s $p" 2>/dev/null | tr -d '\r' | head -1)
  case "$got" in ''|*[!0-9]*) printf 'missing'; return ;; esac
  [ "$got" = "$want" ] || { printf 'size_mismatch:%s' "$got"; return; }
  adb exec-out run-as "$PKG" cat "$p" > "$out" 2>/dev/null
  [ -s "$out" ] || { printf 'missing'; return; }
  first=$(od -An -tx1 -N2 "$out" | tr -d ' \n')
  [ "$first" = "ffd8" ] || { printf 'not_jpeg'; return; }
  dims=$(jpeg_dims "$out")
  case "$dims" in none|"") printf 'unreadable'; return ;; esac
  w=${dims%x*}; h=${dims#*x}
  { [ "$w" -ge 320 ] && [ "$h" -ge 320 ]; } || { printf 'small:%s' "$dims"; return; }
  printf 'ok:%s' "$dims"
}

# camera_verdict <event> <camera_back> <file_check> : PASS | FAIL <reason> | UNPROVEN <reason>.
camera_verdict() {
  local ev=$1 cam=$2 fc=$3 rest path bytes
  # With no camera device there is nothing to exercise. Whatever the camera app answers on such an
  # image - a cancel, a failure, a timeout, or even a file - the run cannot say whether the product
  # works, so it is UNPROVEN. A negative control that passes is a broken gate, and one that fails
  # is a red nobody can use.
  if [ "$cam" = none ]; then
    case "$ev" in
      *"cam /"*)        printf '%s' "UNPROVEN the emulator was started with -camera-back none, yet an outcome arrived ($ev): nothing about the capture path can be concluded from this image"; return ;;
      *"cam canceled"*) printf '%s' "UNPROVEN the emulator was started with -camera-back none: the camera app came back canceled, which is this image's limit, not the product's"; return ;;
      *"cam failed "*)  printf '%s' "UNPROVEN the emulator was started with -camera-back none: the camera app reported '${ev##*cam failed }', which is this image's limit, not the product's"; return ;;
      *)                printf '%s' "UNPROVEN the emulator was started with -camera-back none, so no capture was possible"; return ;;
    esac
  fi
  case "$ev" in
    *no_camera_app*)
      printf '%s' "UNPROVEN this image has no camera app, so the capture path was not exercised (the call said so)"; return ;;
  esac
  case "$ev" in
    ""|*"camera_event=timeout"*)
      if [ "$cam" = none ]; then
        printf '%s' "UNPROVEN the emulator was started with -camera-back none, so no capture was possible"
      else
        printf '%s' "FAIL no camera outcome arrived: the camera app opened and neither a result nor a cancel came back (camera configured: $cam)"
      fi; return ;;
  esac
  case "$ev" in
    *"cam canceled"*) printf '%s' "FAIL the camera app returned canceled, which is not a photo: nothing was captured"; return ;;
    *"cam failed "*)  printf '%s' "FAIL the camera reported a failure: ${ev##*cam failed }"; return ;;
  esac
  case "$ev" in
    *"cam /"*) ;;
    *) printf '%s' "FAIL unrecognised camera outcome: $ev"; return ;;
  esac
  rest=${ev#*cam }
  path=${rest%% *}
  bytes=${rest#* }
  bytes=${bytes%% *}
  case "$bytes" in ''|*[!0-9]*) printf '%s' "FAIL the camera event carries no byte count: $ev"; return ;; esac
  [ "$bytes" -gt 0 ] || { printf '%s' "FAIL the camera reported a zero-byte photo: $ev"; return; }
  case "$fc" in
    ok:*)            printf '%s' "PASS $path $bytes bytes, a JPEG of ${fc#ok:} on the device" ;;
    missing)         printf '%s' "FAIL the camera reported $bytes bytes but $path is not on the device" ;;
    size_mismatch:*) printf '%s' "FAIL the camera reported $bytes bytes but the file is ${fc#size_mismatch:} bytes" ;;
    not_jpeg)        printf '%s' "FAIL $path does not start with FFD8, so it is not a JPEG" ;;
    small:*)         printf '%s' "FAIL the photo is ${fc#small:} px, smaller than 320 on a side" ;;
    *)               printf '%s' "FAIL the photo could not be checked ($fc)" ;;
  esac
}

# camera_selftest : the refusal, demonstrated without an emulator or adb. Each case is an outcome
# this stage has to classify; the expected word is what the stage must then say.
camera_selftest() {
  local bad=0 got
  cam_case() {
    got=$(camera_verdict "$2" "$3" "$4")
    if [ "${got%% *}" = "$5" ]; then
      printf 'selftest ok   %-26s %s\n' "$1" "$got"
    else
      printf 'selftest FAIL %-26s expected %s, got %s\n' "$1" "$5" "$got"; bad=1
    fi
  }
  local j=/data/user/0/dev.ruu.alarm/files/shot.jpg
  cam_case "a real photo"        "alarmdemo camera_event=cam $j 41234"   emulated ok:640x480      PASS
  cam_case "a zero-byte photo"   "alarmdemo camera_event=cam $j 0"       emulated ok:640x480      FAIL
  cam_case "bytes but no file"   "alarmdemo camera_event=cam $j 41234"   emulated missing         FAIL
  cam_case "size does not match" "alarmdemo camera_event=cam $j 41234"   emulated size_mismatch:7 FAIL
  cam_case "not a JPEG"          "alarmdemo camera_event=cam $j 41234"   emulated not_jpeg        FAIL
  cam_case "a 48x48 frame"       "alarmdemo camera_event=cam $j 41234"   emulated small:48x48     FAIL
  cam_case "a cancel"            "alarmdemo camera_event=cam canceled"   emulated -               FAIL
  cam_case "a camera failure"    "alarmdemo camera_event=cam failed io"  emulated -               FAIL
  cam_case "no event, camera on" "alarmdemo camera_event=timeout"        emulated -               FAIL
  cam_case "no event, no camera" "alarmdemo camera_event=timeout"        none     -               UNPROVEN
  cam_case "a cancel, no camera" "alarmdemo camera_event=cam canceled"   none     -               UNPROVEN
  cam_case "a failure, no camera" "alarmdemo camera_event=cam failed io" none     -               UNPROVEN
  cam_case "a photo, no camera"  "alarmdemo camera_event=cam $j 41234"   none     ok:640x480      UNPROVEN
  cam_case "no camera app"       "alarmdemo camera error=channel::camcap no_camera_app" emulated - UNPROVEN
  cam_case "nothing at all"      ""                                      unset    -               FAIL
  # The event the device really prints carries the poll sequence in front of the payload: run
  # 47748729459 printed "alarmdemo camera_event=1 cam canceled". A self-test whose strings are all
  # built here would keep passing if the program started prefixing something else, so the shape the
  # device actually produced is one of the cases.
  cam_case "a real photo, as printed" "alarmdemo camera_event=1 cam $j 41234" emulated ok:640x480 PASS
  cam_case "a cancel, as printed"     "alarmdemo camera_event=1 cam canceled" emulated -          FAIL
  [ "$bad" -eq 0 ] || return 1
  printf 'selftest: every case refused or passed as required\n'
}

case "${1:-}" in
  --camera-selftest) camera_selftest; exit $? ;;
esac

# --- build and install -------------------------------------------------------
apk=$(ls out/*alarm*.apk 2>/dev/null | head -1)
if [ -z "$apk" ] && command -v node >/dev/null 2>&1; then
  say "== build the alarm demo"
  node bin/ruu.js build android tests/alarm/alarmdemo.ruu --package="$PKG" \
    --name="Ruu Alarm" --version-code=1 --out=out >>"$SHOTS/alarm-build.txt" 2>&1 || true
  apk=$(ls out/*alarm*.apk 2>/dev/null | head -1)
fi
[ -n "$apk" ] || fail "no alarm demo APK in out/ and it could not be built: the alarm check did not run"
say "== install $apk"
adb uninstall "$PKG" >/dev/null 2>&1 || true
out=$(adb install -r -t "$apk" 2>&1)
say "$out"
case "$out" in *Success*) ;; *) fail "install of $apk failed: $out" ;; esac
hash_file "$apk" | tee -a "$LOG"
adb shell dumpsys package "$PKG" 2>/dev/null | grep -E "versionCode|versionName|lastUpdateTime" | head -3 | tee -a "$LOG"

# --- helpers -----------------------------------------------------------------
# run_mode <mode line> <marker regex> <max seconds> : write the mode file, autorun the program,
# wait for its done line, print the payload, and fail when it did not report ok=1.
run_mode() {
  local mode=$1 marker=$2 max=$3
  say "== mode: $mode"
  adb shell "run-as $PKG sh -c 'mkdir -p files; echo $mode > files/alarmdemo_mode.txt'" >/dev/null 2>&1 || fail "cannot write files/alarmdemo_mode.txt (is the APK debuggable?)"
  adb logcat -b all -c >/dev/null 2>&1 || true
  # Clearing the buffer is best effort: on the emulator image it can return non-zero and leave the
  # log intact, and then the done line from the previous mode satisfies the wait below on its
  # first pass, so the mode is judged on the previous mode's output. Count the done lines already
  # in the buffer and wait for one more; that holds whether or not the clear took.
  local before
  before=$(adb logcat -d -s ruu:I 2>/dev/null | grep -cF 'alarmdemo done mode=selftest' || true)
  adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
  sleep 1
  adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
  # Wait for the process to actually go: a start issued while the old instance is still finishing
  # is delivered to that instance ("Activity not started, intent has been delivered to currently
  # running top-most instance") and the program never runs again.
  local k=0
  while [ "$k" -lt 20 ]; do
    [ -z "$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r')" ] && break
    sleep 1
    k=$((k + 1))
  done
  adb shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || true
  adb shell am start -n "$PKG/dev.ruu.app0.MainActivity" --es ruu_mode program >>"$LOG" 2>&1
  local i=0 payload="" now=0
  while [ "$i" -lt "$max" ]; do
    payload=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo ' | tail -40)
    now=$(adb logcat -d -s ruu:I 2>/dev/null | grep -cF 'alarmdemo done mode=selftest' || true)
    if [ "$now" -gt "$before" ] && printf '%s\n' "$payload" | grep -qE "$marker"; then break; fi
    sleep 2
    i=$((i + 2))
  done
  printf '%s\n' "$payload" | tee -a "$LOG"
  printf '%s\n' "$payload" | grep -qE "$marker" || fail "mode '$mode' never reported /$marker/ within ${max}s"
  printf '%s\n' "$payload" | grep -qE 'alarmdemo done mode=[a-z0-9]+ ok=1' || fail "mode '$mode' reported a failure, see $LOG"
}

app_log() { adb shell "run-as $PKG sh -c 'cat files/alarm_log.txt'" 2>/dev/null; }

# --- 0. the fallbacks, one path at a time -----------------------------------
# "denied" is POST_NOTIFICATIONS refused: the notification path is skipped and the app is started
# instead. "deaf" is that plus a refused background start, so only the ringtone is left. Both run
# with the app in the foreground, so the assertions are about the paths and not about the screen.
say "== fallback: notification off"
run_mode "selftest denied" 'alarmdemo done mode=selftest' 90
denied=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo selftest mode=denied' | tail -1)
case "$denied" in
  *"posted=0"*"started=1"*) say "denied: $denied" ;;
  *) fail "with notifications denied the alarm did not fall through to starting the app: '$denied'" ;;
esac
say "== fallback: notification and activity off"
run_mode "selftest deaf" 'alarmdemo done mode=selftest' 90
deaf=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo selftest mode=deaf' | tail -1)
case "$deaf" in
  *"posted=0"*"started=0"*"sound=1"*) say "deaf: $deaf" ;;
  *) fail "with notifications and the activity both unavailable the alarm made no sound: '$deaf'" ;;
esac

# --- 1. set the alarms, take the wake lock ----------------------------------
run_mode "set" 'alarmdemo done mode=set' 90

# --- 2. the app is closed when it rings -------------------------------------
say "== background the app and wait for alarm A"
adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
sleep 2
# "Closed" has to mean the process is gone, not that the package was force-stopped: a force-stop
# cancels every alarm the package holds, so A could never arrive and this stage would fail
# whatever the app did. Kill the process and leave the alarm registered with the system.
adb shell am kill "$PKG" >/dev/null 2>&1 || true
sleep 2
pid=$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r')
if [ -n "$pid" ]; then
  # A process the system will not reclaim on its own, because it still holds a service.
  adb shell "run-as $PKG kill -9 $pid" >/dev/null 2>&1 || adb shell kill -9 "$pid" >/dev/null 2>&1 || true
  sleep 1
  pid=$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r')
fi
[ -z "$pid" ] || fail "the app is still running (pid $pid) after the kill: a fire now would not prove the alarm works with the app closed"
say "== the alarm the system holds for A"
adb shell dumpsys alarm 2>/dev/null | grep -F "$PKG" | head -10 | tee -a "$LOG"
say "app process gone, waiting for A"
i=0
fired=0
while [ "$i" -lt "$A_FIRE_WAIT" ]; do
  if app_log | grep -qE 'fire id=A'; then fired=1; break; fi
  sleep 5
  i=$((i + 5))
done
[ "$fired" = "1" ] || fail "alarm A never fired within ${A_FIRE_WAIT}s with the app closed"
app_log | grep -E 'fire id=A|set id=' | tee -a "$LOG"

# --- 3. the notification really exists --------------------------------------
say "== the notification the fire posted"
notif=$(adb shell dumpsys notification --noredact 2>/dev/null | grep -F 'Alarm A' | head -3)
if [ -z "$notif" ]; then
  fail "alarm A fired but no notification for it is in the system's notification list (POST_NOTIFICATIONS denied, or the post failed)"
fi
printf '%s\n' "$notif" | tee -a "$LOG"

# --- 4. a restart re-arms what was stored -----------------------------------
# B was set ten minutes out and has not fired, so it is the one a restart must not lose.
say "== reboot: B must come back armed"
adb reboot >/dev/null 2>&1 || fail "adb reboot failed"
adb wait-for-device >/dev/null 2>&1 || fail "the device never came back on adb"
i=0
booted=0
while [ "$i" -lt "$BOOT_WAIT" ]; do
  if [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; then booted=1; break; fi
  sleep 5
  i=$((i + 5))
done
[ "$booted" = "1" ] || fail "the device did not report sys.boot_completed=1 within ${BOOT_WAIT}s after the reboot"
# The boot receiver runs at boot; give it a moment to write its line before reading.
sleep 20
boot_line=$(app_log | grep -E 'boot android.intent.action.BOOT_COMPLETED' | tail -1)
[ -n "$boot_line" ] || fail "the boot receiver never ran: no boot line in the app's alarm log, so nothing was re-armed"
say "boot: $boot_line"
case "$boot_line" in
  *rearm=1/1*) ;;
  *) fail "the boot receiver re-armed the wrong set: '$boot_line' (expected rearm=1/1, B only)" ;;
esac

# The store is what the re-arm reads, so it must still hold B and nothing else.
run_mode "list" 'alarmdemo done mode=list' 90
list=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo list ' | tail -20)
printf '%s\n' "$list" | grep -qE 'alarmdemo list n=1' || fail "after the restart the store does not hold exactly one alarm: $list"
printf '%s\n' "$list" | grep -qE 'alarmdemo list id=B at=[0-9]+ future' || fail "after the restart B is not stored as a future alarm: $list"

# --- 5. an alarm set after the restart still fires --------------------------
say "== an alarm set after the restart fires too"
run_mode "set1 90000 C" 'alarmdemo done mode=set1' 90
adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
sleep 2
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
i=0
fired=0
while [ "$i" -lt "$C_FIRE_WAIT" ]; do
  if app_log | grep -qE 'fire id=C'; then fired=1; break; fi
  sleep 5
  i=$((i + 5))
done
[ "$fired" = "1" ] || fail "the alarm set after the restart never fired within ${C_FIRE_WAIT}s"
app_log | grep -E 'fire id=C' | tee -a "$LOG"

# --- 6. vibration, which needs no alarm at all ------------------------------
run_mode "buzz" 'alarmdemo done mode=buzz' 90

# --- 7. the rest of the platform batch --------------------------------------
# toast, battery, network, the foreground service (started and stopped, each state read back), and
# open_app both ways: a package that does not exist must fail with a named error, not report
# success. Settings is opened last because it takes the screen.
say "== toast, battery, network, foreground service, open_app"
run_mode "misc" 'alarmdemo done mode=misc' 120
misc=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo ' | tail -30)
printf '%s\n' "$misc" | tee -a "$LOG"
printf '%s\n' "$misc" | grep -qE 'alarmdemo toast ok=true' || fail "toast did not report shown: $misc"
printf '%s\n' "$misc" | grep -qE 'alarmdemo battery level=[0-9]+' || fail "battery did not report a level: $misc"
printf '%s\n' "$misc" | grep -qE 'alarmdemo net connected=(true|false) kind=' || fail "net did not report a state: $misc"
printf '%s\n' "$misc" | grep -qE 'alarmdemo fsvc_start ok=true' || fail "the foreground service did not start: $misc"
printf '%s\n' "$misc" | grep -qE 'alarmdemo fsvc_state running' || fail "the foreground service does not report running after start: $misc"
printf '%s\n' "$misc" | grep -qE 'alarmdemo fsvc_state2 stopped' || fail "the foreground service does not report stopped after stop: $misc"
printf '%s\n' "$misc" | grep -qE 'alarmdemo open_missing error=channel::open no_handler' || fail "opening a missing package did not fail with no_handler: $misc"
printf '%s\n' "$misc" | grep -qE 'alarmdemo open_settings ok=true' || fail "opening Settings failed: $misc"
# --- 8. saving, sharing and recording --------------------------------------
# The microphone is the one path with a runtime permission, so it is tested twice: first with the
# permission revoked, where it must fail with the named error and not silently record nothing, then
# granted, where it must produce a file with bytes in it.
say "== save, share, record (permission refused first)"
adb shell pm revoke "$PKG" android.permission.RECORD_AUDIO >/dev/null 2>&1 || true
run_mode "media" 'alarmdemo done mode=media' 120
media=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo ' | tail -30)
printf '%s\n' "$media" | tee -a "$LOG"
printf '%s\n' "$media" | grep -qE 'alarmdemo save uri=content://' || fail "saving the file returned no content uri: $media"
printf '%s\n' "$media" | grep -qE 'alarmdemo share uri=content://' || fail "sharing the file returned no content uri: $media"
printf '%s\n' "$media" | grep -qE 'alarmdemo rec error=channel::rec perm_denied' || fail "recording without RECORD_AUDIO did not fail with perm_denied: $media"

say "== record with the permission granted"
adb shell pm grant "$PKG" android.permission.RECORD_AUDIO >/dev/null 2>&1 || fail "could not grant RECORD_AUDIO"
run_mode "media" 'alarmdemo done mode=media' 120
media2=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo ' | tail -30)
printf '%s\n' "$media2" | tee -a "$LOG"
printf '%s\n' "$media2" | grep -qE 'alarmdemo rec started=true' || fail "recording did not start with RECORD_AUDIO granted: $media2"
printf '%s\n' "$media2" | grep -qE 'alarmdemo rec stopped bytes=[1-9][0-9]*' || fail "the recording produced no bytes: $media2"
# The auto-stop is a separate promise: the recorder must close its own file and leave bytes in it.
printf '%s\n' "$media2" | grep -qE 'alarmdemo rec2 autostop bytes=[1-9][0-9]*' || fail "the auto-stop left no bytes in its file: $media2"
# The saved file must exist where a user would find it, not only in the app's own directory.
saved=$(adb shell ls -1 /sdcard/Download/Ruu 2>/dev/null | tr -d '\r')
case "$saved" in
  *ruu-note.txt*) say "saved file present in Download/Ruu: $saved" ;;
  *) fail "no saved file in /sdcard/Download/Ruu (saw: $saved)" ;;
esac

# --- 9. the camera: a photo, or a named reason there is none -----------------
# The call proves the intent resolved and the camera app came up. That is not a photo, and until
# now it was all this stage measured: it pressed BACK four seconds after the launch and accepted
# the cancel, so a green run proved the activity returned and nothing about whether a picture can
# be taken. The stage now presses the shutter, waits for the result, and asserts the file itself:
# a nonzero size, a file of that size on the device, an FFD8 header, and the dimensions read out
# of the JPEG's own SOF segment. With no camera configured it records UNPROVEN - the environment
# declining to answer - which is not a pass; with a camera configured and no photo it fails.

# cam_shutter : press the shutter, by the node the dump names, or by the camera key.
cam_shutter() {
  local xml="$SHOTS/camera-ui.xml" node b
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
  adb pull /sdcard/ui.xml "$xml" >/dev/null 2>&1 || true
  if [ -s "$xml" ]; then
    node=$(tr '>' '\n' < "$xml" | grep -iE 'resource-id="[^"]*(shutter|capture_button|photo_button)|content-desc="[^"]*(shutter|capture|take photo|take picture)' | head -1)
    if [ -n "$node" ]; then
      b=$(printf '%s' "$node" | sed -n 's/.*bounds="\[\([0-9-]*\),\([0-9-]*\)\]\[\([0-9-]*\),\([0-9-]*\)\]".*/\1 \2 \3 \4/p')
      if [ -n "$b" ]; then
        set -- $b
        say "camera: tapping the shutter at $(( ($1 + $3) / 2 )),$(( ($2 + $4) / 2 ))"
        adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 )) >/dev/null 2>&1 || true
        return 0
      fi
    fi
  fi
  say "camera: no shutter node in the dump, sending KEYCODE_CAMERA (27)"
  adb shell input keyevent 27 >/dev/null 2>&1 || true
}

# cam_confirm : some camera apps show the shot for review before they return; press that.
cam_confirm() {
  local xml="$SHOTS/camera-confirm.xml" node b
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
  adb pull /sdcard/ui.xml "$xml" >/dev/null 2>&1 || true
  [ -s "$xml" ] || return 0
  node=$(tr '>' '\n' < "$xml" | grep -iE 'content-desc="[^"]*(done|ok|accept|save|use photo|confirm)|text="[^"]*(DONE|Done|OK)' | head -1)
  [ -n "$node" ] || return 0
  b=$(printf '%s' "$node" | sed -n 's/.*bounds="\[\([0-9-]*\),\([0-9-]*\)\]\[\([0-9-]*\),\([0-9-]*\)\]".*/\1 \2 \3 \4/p')
  [ -n "$b" ] || return 0
  set -- $b
  say "camera: the camera app is showing the shot for review, tapping the confirm at $(( ($1 + $3) / 2 )),$(( ($2 + $4) / 2 ))"
  adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 )) >/dev/null 2>&1 || true
}

# cam_state <tag> : what the app's own directories and the media store hold, printed and returned.
# "A cancelled capture leaves nothing in the gallery" is the reason this path is a FileProvider
# rather than an IS_PENDING=0 insert, so it is measured here rather than asserted: the cache
# directory the provider hands out, the app's own files directory, and the number of rows in the
# media store's images table.
# cam_media : how many rows the images table has, or the error the query returned.
# `grep -c` alone would answer 0 for a query that failed, and a failed query reading as "no rows" is
# the same shape as a count that counts its own log line: the number would describe the measurement's
# failure as the thing being measured being clean.
cam_media() {
  local out
  out=$(adb shell content query --uri content://media/external/images/media --projection _id 2>&1 | tr -d '\r')
  case "$out" in
    "")                 printf '%s' "0" ;;
    # `content query` says "No result found." for a table with no matching rows. That is an empty
    # table, not a failure, and calling it an error would be the same defect in the other direction.
    *"No result found"*) printf '%s' "0" ;;
    *"_id="*)           printf '%s' "$(printf '%s\n' "$out" | grep -c '_id=')" ;;
    *)                  printf '%s' "error:$(printf '%s' "$out" | head -1 | cut -c1-60)" ;;
  esac
}

# cam_ls <dir> : the directory's entries, or "absent" when it does not exist, or "error:<text>".
# The three cases are kept apart because an empty listing and a listing that failed look identical
# otherwise, and the whole point of these lines is to say what is in the directory.
cam_ls() {
  local out
  out=$(adb shell run-as "$PKG" ls -A "$1" 2>&1 | tr -d '\r' | tr '\n' ' ')
  case "$out" in
    *"No such file"*)      printf '%s' "absent" ;;
    *"Permission denied"*) printf '%s' "error:permission_denied" ;;
    "")                    printf '%s' "" ;;
    *)                     printf '%s' "$out" ;;
  esac
}

cam_state() {
  local tag=$1 cache files media
  cache=$(cam_ls cache/ruu-capture)
  files=$(cam_ls files)
  media=$(cam_media)
  # say on stderr: this function is called in a command substitution, so anything it writes to
  # stdout is captured into the variable instead of reaching the log. The first version of this
  # printed its listing to stdout and the leftovers line then counted the words of its own log line -
  # "cache_entries_before=24" on a run where the cache directory held one file.
  say "camera: app state $tag cache=[${cache}] files=[${files}] media_rows=${media}" >&2
  printf '%s' "${cache}|${files}|${media}"
}

say "== camera"
say "camera: this emulator was started with -camera-back $CAM_BACK"
# No camera app at all: a real case, not a simulation. The packages are disabled, so the capture
# call has nothing to resolve and must answer no_camera_app rather than hang or pass.
if [ "${ALARM_CAM_APP_ABSENT:-}" = 1 ]; then
  say "camera: ALARM_CAM_APP_ABSENT=1, disabling the camera packages so the capture call has no app"
  for p in com.android.camera2 com.android.camera com.google.android.GoogleCamera; do
    adb shell pm disable-user --user 0 "$p" >/dev/null 2>&1 || true
  done
  say "camera: disabled packages now: $(adb shell pm list packages -d 2>/dev/null | tr -d '\r' | tr '\n' ' ')"
fi
adb logcat -c >/dev/null 2>&1 || true
adb shell "run-as $PKG sh -c 'mkdir -p files; echo camera > files/alarmdemo_mode.txt'" >/dev/null 2>&1 || true
# The share step leaves its chooser on top of the app's task, and the app's activity record stays in
# the stack after its process dies, so a plain start is answered with "Activity not started, intent
# has been delivered to currently running top-most instance" and no program runs. Back out of the
# chooser, then use -S, which stops the package and starts the activity in one step.
adb shell input keyevent KEYCODE_BACK >/dev/null 2>&1 || true
sleep 1
adb shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || true
start_out=$(adb shell am start -S -n "$PKG/dev.ruu.app0.MainActivity" --es ruu_mode program 2>&1)
printf '%s\n' "$start_out" >> "$LOG"
case "$start_out" in
  *"Warning: Activity not started"*)
    # Still answered with the running-instance warning: finish the stop and start once more.
    adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
    sleep 3
    adb shell am start -n "$PKG/dev.ruu.app0.MainActivity" --es ruu_mode program >>"$LOG" 2>&1 ;;
esac
i=0
launched=""
while [ "$i" -lt 60 ]; do
  launched=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo camera ' | tail -2)
  case "$launched" in
    *"launched=true"*|*"no_camera_app"*) break ;;
  esac
  sleep 2
  i=$((i + 2))
done
printf '%s\n' "$launched" | tee -a "$LOG"
case "$launched" in
  *no_camera_app*)
    v=$(camera_verdict "$launched" "$CAM_BACK" -)
    say "camera: $v"
    CAM_VERDICT=${v%% *}
    echo "::warning::camera stage ${CAM_VERDICT}: ${v#* }" ;;
  *"launched=true"*)
    # The camera app is a foreign window: our activity is paused, so anything sent now goes to the
    # camera, not to us. Wait for it to be the resumed activity before touching the screen, and
    # never press BACK - BACK is the cancel this stage used to accept as a pass.
    act=""
    i=0
    while [ "$i" -lt 20 ]; do
      act=$(adb shell dumpsys activity activities 2>/dev/null | tr -d '\r' | grep -m1 -E "mResumedActivity|topResumedActivity")
      case "$act" in
        *"$PKG"*|"") sleep 1; i=$((i + 1)); continue ;;
        *) break ;;
      esac
    done
    case "$act" in
      *"$PKG"*|"") fail "the camera call said launched=true but no camera window came to the front within 20 s (resumed activity: '$act')" ;;
    esac
    case "$act" in
      *[Ll]auncher*)
        # On an image with no camera device the capture call still says launched=true, the camera app
        # starts and finishes, and what is actually in front is the launcher. Saying "the camera app is
        # in front" there is a false statement about the device in the line a reader would quote.
        say "camera: no camera window came to the front; the resumed activity is the launcher: $act" ;;
      *) say "camera: the camera app is in front: $act" ;;
    esac
    sleep 2
    cam_before=$(cam_state before)
    cam_shutter
    i=0
    ev=""
    confirmed=""
    while [ "$i" -lt 60 ]; do
      ev=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo camera_event=' | tail -1)
      [ -n "$ev" ] && break
      if [ "${ALARM_CAM_CANCEL:-}" = 1 ]; then
        # The cancel path: the photo is in the camera app's review screen and BACK is pressed, which
        # is what a person does when they change their mind. This run is dispatched to see the
        # refusal and the cleanliness of the app's directories afterwards, so the verdict is
        # expected to be FAIL - a cancel is not a photo - and the log says so before it fails.
        if [ -z "$confirmed" ] && [ "$i" -ge 4 ]; then
          confirmed=1
          say "camera: cancel mode - pressing BACK on the camera app to cancel the capture"
          adb shell input keyevent KEYCODE_BACK >/dev/null 2>&1 || true
        fi
      elif [ "$i" -ge 10 ] && [ -z "$confirmed" ]; then confirmed=1; cam_confirm; fi
      sleep 2
      i=$((i + 2))
    done
    # Whatever happened, what the app left behind is measured before the verdict is read.
    cam_after=$(cam_state after)
    before_cache=${cam_before%%|*}; after_cache=${cam_after%%|*}
    after_files=${cam_after#*|}; after_files=${after_files%%|*}
    before_media=${cam_before##*|}; after_media=${cam_after##*|}
    case "$after_files" in
      *shot.jpg*) shot_left=yes ;;
      *) shot_left=no ;;
    esac
    # The listings, not a count of them: a count was what went wrong the first time this line existed.
    say "camera: leftovers after the capture attempt: shot_in_files=$shot_left media_rows_before=${before_media} media_rows_after=${after_media}"
    say "camera: cache dir before=[${before_cache}] after=[${after_cache}] files dir after=[${after_files}]"
    if [ -n "${ALARM_CAM_FORCE_EVENT:-}" ]; then
      ev="alarmdemo camera_event=${ALARM_CAM_FORCE_EVENT}"
      say "camera: SIMULATED outcome from ALARM_CAM_FORCE_EVENT (test hook, not a device result): '$ev'"
    fi
    printf '%s\n' "$ev" | tee -a "$LOG"
    # The program prints a note after the event that says which of the two failures it was - "came
    # back with a cancel" against "never came back" - and the stage used to print only the event, so
    # the note existed on the device and never reached the log a reader sees. Wait for it, briefly:
    # it is printed immediately after the event line.
    note=""
    j=0
    while [ "$j" -lt 6 ]; do
      note=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo camera_note=' | tail -1)
      [ -n "$note" ] && break
      sleep 1
      j=$((j + 1))
    done
    if [ -n "$note" ]; then
      printf '%s\n' "$note" | tee -a "$LOG"
    else
      say "camera: the program printed no camera_note line (the event alone does not say which failure this was)"
    fi
    fc="-"
    case "$ev" in
      *"cam /"*)
        fc=$(cam_file_check "$(printf '%s' "${ev#*cam }" | awk '{print $1}')" "$(printf '%s' "${ev#*cam }" | awk '{print $2}')")
        say "camera: file check on the device: $fc" ;;
    esac
    v=$(camera_verdict "$ev" "$CAM_BACK" "$fc")
    if [ "${ALARM_CAM_CANCEL:-}" = 1 ]; then
      say "camera: cancel mode - this run was dispatched to see the refusal below, and it is the result, not a regression"
    fi
    say "camera: $v"
    CAM_VERDICT=${v%% *}
    case "$CAM_VERDICT" in
      PASS) ;;
      UNPROVEN) echo "::warning::camera stage UNPROVEN: ${v#* }" ;;
      *) fail "camera: ${v#* }" ;;
    esac ;;
  *) fail "the camera call neither launched nor reported no_camera_app: '$launched'" ;;
esac
say "camera: verdict $CAM_VERDICT"

# The service must be gone from the system's own view, not only from our flag.
svc=$(adb shell dumpsys activity services "$PKG" 2>/dev/null | grep -c "WorkService")
say "dumpsys WorkService entries after stop: $svc"

say "alarm: fallbacks, set, fire with the app closed, notification, restart re-arm and post-restart fire all PASS on this runtime"
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
exit 0
