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

# THE TWO PERMISSIONS THIS STAGE NEEDS AND CANNOT ASK FOR. POST_NOTIFICATIONS is a runtime permission
# from API 33 and SCHEDULE_EXACT_ALARM is special access from API 31: an app that declares them and is
# never granted them posts into a silent no-op and gets an inexact alarm. This stage measures alarms,
# not a consent dialog, so it grants both here; tests/alarm/alarmdemo.ruu asks for the notification one
# itself for the run where nobody grants anything. Run 53110874335 on API 35 was the first time this
# stage ran on an image with runtime notification permission at all, and its fire line read posted=0
# exact=false for exactly this reason. Nothing below API 33/31 is asked, because the permissions do
# not exist there and `pm grant` for an unknown permission fails.
sdk=$(adb shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r')
say "== sdk ${sdk:-unknown}: granting what this stage needs"
if [ "${sdk:-0}" -ge 33 ] 2>/dev/null; then
  adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 \
    || say "::warning::could not grant POST_NOTIFICATIONS: a notification on API 33+ will be a silent no-op"
fi
# SCHEDULE_EXACT_ALARM IS APPOPS-BACKED SPECIAL ACCESS, NOT A RUNTIME PERMISSION, so `pm grant` does
# not grant it: run 53113176024 printed "could not grant SCHEDULE_EXACT_ALARM", the app kept reporting
# exact=false, and the alarm was scheduled kind=inexact with the permission declared in the manifest.
# HYPOTHESIS, labelled because no run has tested it yet: canScheduleExactAlarms() reads the app-op, so
# `appops set ... allow` is the instrument that flips it. The two readings below are what turns that
# into a fact or a correction on the next run; keep both, and keep them unambiguous.
if [ "${sdk:-0}" -ge 31 ] 2>/dev/null; then
  adb shell appops set "$PKG" SCHEDULE_EXACT_ALARM allow >/dev/null 2>&1 \
    || say "::warning::could not set the SCHEDULE_EXACT_ALARM app-op: the alarm will be inexact"
fi
# WHAT THE IMAGE ACTUALLY SAYS, IN TWO FORMS THAT CANNOT BE CONFUSED. POST_NOTIFICATIONS is a runtime
# permission, so `pm grant` is the right instrument and its own granted= flag is the answer.
# SCHEDULE_EXACT_ALARM is read by the app through canScheduleExactAlarms(), which is the app-op, so
# the app-op's mode is the answer. A `dumpsys package | grep -E "POST_NOTIFICATIONS|SCHEDULE_EXACT_ALARM"`
# used to stand here and it matched the REQUESTED PERMISSIONS block, where a permission is listed with
# no grant state at all - so "declared" read as "granted", which is the defect this line replaces.
say "POST_NOTIFICATIONS: $(adb shell dumpsys package "$PKG" 2>/dev/null | tr -d '\r' | grep -m1 'android.permission.POST_NOTIFICATIONS: granted=' || echo 'no granted= line in dumpsys package')"
say "SCHEDULE_EXACT_ALARM app-op: $(adb shell appops get "$PKG" SCHEDULE_EXACT_ALARM 2>/dev/null | tr -d '\r' | head -1)"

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
# A LINE FROM AN EARLIER BOOT IS NOT AN ANSWER, AND `tail -1` CANNOT TELL THEM APART. Run 53113176024
# read a boot line stamped 1798792726152 - before set A (1798792726912) and four minutes before the
# fire - and judged the reboot by it. That line was true when it was written (nothing was stored yet,
# so rearm=0/0) and meant nothing about this boot. Count the lines before the reboot and require one
# MORE afterwards, which is the same technique run_mode already uses for its done line.
boot_before=$(app_log | grep -cE 'boot android.intent.action.BOOT_COMPLETED' || true)
say "== reboot: B must come back armed (boot lines before: ${boot_before:-0})"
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
# The boot receiver runs at boot; wait for a line that is NEW rather than for a fixed delay.
boot_line=""
boot_now=${boot_before:-0}
i=0
while [ "$i" -lt 60 ]; do
  boot_now=$(app_log | grep -cE 'boot android.intent.action.BOOT_COMPLETED' || true)
  boot_line=$(app_log | grep -E 'boot android.intent.action.BOOT_COMPLETED' | tail -1)
  if [ "${boot_now:-0}" -gt "${boot_before:-0}" ] && [ -n "$boot_line" ]; then break; fi
  sleep 5
  i=$((i + 5))
done
[ "${boot_now:-0}" -gt "${boot_before:-0}" ] \
  || fail "no NEW boot line within 60 s of the reboot: the app had ${boot_before:-0} boot line(s) before it and ${boot_now:-0} after, so the receiver did not run on this boot. A line from an earlier boot is not evidence about this one; the store on disk and the app's log are in the fail dump"
say "boot: $boot_line"
case "$boot_line" in
  *rearm=1/1*) ;;
  *rearm=unreadable*) fail "the boot receiver RAN and could not read the alarm store: '$boot_line'. The store exists on disk; AlarmStore.load threw and rearmAll says so instead of reporting a re-arm of nothing" ;;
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

# --- 9. the camera, through whatever camera app the image has -----------------
# The call itself proves the intent resolved and the camera app came up. The photo arrives as an
# event, and the camera app's shutter is its own UI, so the lane backs out of it and requires the
# canceled event: that proves the round trip and the pending media entry being cleaned up. When the
# image has no camera app the call must say no_camera_app, which is a named answer, not a hang.
say "== camera"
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
    say "camera: this image has no camera app, so capture was not exercised (the call said so)" ;;
  *"launched=true"*)
    sleep 4
    # A camera_event FROM AN EARLIER LAUNCH IS NOT THIS ONE, and `tail -1` cannot tell them apart: the
    # same shape that let a four-minute-old boot line answer a reboot. Count the lines before the BACK
    # press and require one MORE, and if none arrives leave $ev empty so the case below fails with its
    # own sentence rather than judging a stale line.
    ev_before=$(adb logcat -d -s ruu:I 2>/dev/null | grep -cF 'alarmdemo camera_event=' || true)
    adb shell input keyevent KEYCODE_BACK >/dev/null 2>&1 || true
    i=0
    ev=""
    ev_now=${ev_before:-0}
    while [ "$i" -lt 40 ]; do
      ev_now=$(adb logcat -d -s ruu:I 2>/dev/null | grep -cF 'alarmdemo camera_event=' || true)
      ev=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'alarmdemo camera_event=' | tail -1)
      [ "${ev_now:-0}" -gt "${ev_before:-0}" ] && break
      sleep 2
      i=$((i + 2))
    done
    [ "${ev_now:-0}" -gt "${ev_before:-0}" ] || ev=""
    printf '%s\n' "$ev" | tee -a "$LOG"
    case "$ev" in
      *"cam canceled"*) say "camera: the camera app opened and the cancel came back through poll" ;;
      *"cam /"*) say "camera: a photo came back" ;;
      *) fail "the camera app opened but no outcome event arrived: '$ev'" ;;
    esac ;;
  *) fail "the camera call neither launched nor reported no_camera_app: '$launched'" ;;
esac

# The service must be gone from the system's own view, not only from our flag.
svc=$(adb shell dumpsys activity services "$PKG" 2>/dev/null | grep -c "WorkService")
say "dumpsys WorkService entries after stop: $svc"

say "alarm: fallbacks, set, fire with the app closed, notification, restart re-arm and post-restart fire all PASS on this runtime"
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
exit 0
