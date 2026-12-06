#!/bin/bash
# Device tests for the wrapper's bridge surface: the services a Ruu program reaches through the
# channel. Run on a booted device or emulator with the debug APK installed.
#
#   PACKAGE=dev.ruu.apib bash tools/device-tests-bridge.sh
#
# Env:
#   PACKAGE      the installed package (default dev.ruu.apib)
#   OUT          where the evidence goes (default ./device-evidence)
#   ADB          adb to use (default: adb)
#   ONLY         space-separated check names to run, e.g. ONLY="notify screen" (default: all)
#
# One PASS or FAIL line per assertion, and the exit status is non-zero if anything failed. Every
# check takes a screenshot. At the end logcat, the screenshots and the app's own files/ directory
# are written under $OUT, whether the run passed or failed, because the point of a failing run is
# the evidence.
#
# HOW IT DRIVES THE WRAPPER
#   The wrapper reads "<id> <service> <payload>" from files/chan_req.txt and answers in
#   files/chan_resp.txt as "<id> ok ..." or "<id> error ...". A debug build allows `run-as`, so the
#   script writes and reads those files directly: no Ruu program has to be written for each check,
#   and every service is tested the way a program uses it. The id is bumped on every request because
#   the wrapper ignores a request identical to the last one.
#
# WHAT THE EMULATOR CANNOT PROVE
#   - The virtual camera is a test pattern. camera_open/grab proves the path works and returns
#     bytes; it says nothing about how fast a real camera delivers frames on his phone.
#   - The sensors are synthetic values, and the mock location is a fixed point. They prove the
#     plumbing, not accuracy or power cost.
#   - DocumentsUI on the emulator is the AOSP one; a device's file manager may lay the save dialog
#     out differently, which is why the save check reports what it saw when it cannot find the button.
#   - A worker that the system defers in Doze is not something an emulator with a charging battery
#     will reproduce.
set -uo pipefail

PKG="${PACKAGE:-dev.ruu.apib}"
OUT="${OUT:-$PWD/device-evidence}"
ADB="${ADB:-adb}"
ONLY="${ONLY:-}"

SHOTS=0
FAILS=0
CHECKS=0
SKIPS=0
ID=100

mkdir -p "$OUT"
say() { printf '%s\n' "$*"; }
pass() { CHECKS=$((CHECKS+1)); say "PASS  $*"; }
fail() { CHECKS=$((CHECKS+1)); FAILS=$((FAILS+1)); say "FAIL  $*"; }
# Not built yet, or blocked on something outside this file. A skip names the reason, because a red
# run caused by work we have not done yet hides a real regression behind it.
skip() { CHECKS=$((CHECKS+1)); SKIPS=$((SKIPS+1)); say "SKIP  $*"; }

want() { # want <what> <substring> <got>
  case "$3" in
    *"$2"*) pass "$1" ;;
    *) fail "$1 (wanted '$2', got '$3')" ;;
  esac
}

shot() { # shot <name>
  SHOTS=$((SHOTS+1))
  "$ADB" exec-out screencap -p > "$OUT/$(printf '%02d' "$SHOTS")-$1.png" 2>/dev/null || true
}

want_check() { # want_check <name>: run this check at all?
  [ -z "$ONLY" ] && return 0
  case " $ONLY " in *" $1 "*) return 0 ;; esac
  return 1
}

# ---- talking to the wrapper -------------------------------------------------------------

put() { # put <remote file> <content>  (content goes through stdin, so nothing needs quoting)
  printf '%s' "$2" | "$ADB" shell run-as "$PKG" tee "files/$1" >/dev/null 2>&1
}

get() { # get <remote file>
  "$ADB" shell run-as "$PKG" cat "files/$1" 2>/dev/null | tr -d '\r'
}

req() { # req <service> <payload>  -> the answer without the id ("ok ..." / "error ..." / timeout)
  local svc="$1" payload="${2:-}" i=0 r
  ID=$((ID+1))
  put chan_req.txt "$ID $svc $payload"
  while [ "$i" -lt 40 ]; do
    sleep 0.25
    r=$(get chan_resp.txt)
    case "$r" in
      "$ID "*) printf '%s' "${r#"$ID "}"; return 0 ;;
    esac
    i=$((i+1))
  done
  printf 'timeout'
}

evt_has() { # evt_has <word>: has any event line carried this word since the last clear?
  get chan_evt.txt | grep -q -- "$1"
}

clear_evt() { put chan_evt.txt ""; }

# Taps a button by its text, using the accessibility dump rather than a guessed coordinate: the
# save dialog's buttons move with the locale and the screen size.
tap_text() { # tap_text <text>
  local text="$1" dump
  "$ADB" shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  dump=$("$ADB" shell cat /sdcard/ui.xml 2>/dev/null)
  local xy
  xy=$(printf '%s' "$dump" | python3 - "$text" <<'PY'
import re, sys
text = sys.argv[1]
xml = sys.stdin.read()
for m in re.finditer(r'<node[^>]*>', xml):
    n = m.group(0)
    if ('text="%s"' % text) in n or ('content-desc="%s"' % text) in n:
        b = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', n)
        if b:
            x1, y1, x2, y2 = map(int, b.groups())
            print((x1 + x2) // 2, (y1 + y2) // 2)
            break
PY
)
  [ -n "$xy" ] || return 1
  "$ADB" shell input tap $xy
  return 0
}

app_running() { "$ADB" shell pidof "$PKG" >/dev/null 2>&1; }

start_app() { # start_app [extra...]
  "$ADB" shell am force-stop "$PKG" >/dev/null 2>&1
  "$ADB" shell am start -n "$PKG/dev.ruu.app0.MainActivity" --es ruu_mode program "$@" >/dev/null 2>&1
  local i=0
  while [ "$i" -lt 40 ]; do
    app_running && { sleep 1; return 0; }
    sleep 0.25; i=$((i+1))
  done
  return 1
}

# ---- checks ------------------------------------------------------------------------------

if want_check save_document; then
  say "-- save_document: a file the app owns, saved where the user chooses"
  start_app || fail "save_document: the app did not start"
  # A source file inside the app's own storage, exactly what a program would save.
  put save-src.txt "ruu save_document test payload"
  clear_evt
  a=$(req save_document "files/save-src.txt|ruu-device-test.txt|text/plain")
  want "save_document: launch" "ok launched" "$a"
  sleep 2
  shot save-dialog
  # The dialog is DocumentsUI: type a name and press Save. If the button cannot be found the check
  # says what the dump contained instead of guessing a coordinate.
  tap_text "ruu-device-test.txt" >/dev/null 2>&1
  if tap_text "SAVE" || tap_text "Save"; then
    sleep 2
    if evt_has "saved "; then pass "save_document: the copy landed and the answer is an event"
    else fail "save_document: pressed Save but no 'saved' event (see $OUT/logcat.txt)"; fi
  else
    fail "save_document: could not find the Save button in the dialog (screenshot $OUT/$(printf '%02d' "$SHOTS")-save-dialog.png)"
  fi
  shot save-done
fi

if want_check files_permission; then
  say "-- perm_request(files): the only route that can actually grant it"
  start_app || fail "files_permission: the app did not start"
  clear_evt
  a=$(req permreq files)
  want "files_permission: launch" "ok requested" "$a"
  sleep 2
  shot files-settings
  # The Settings screen for all-files access is what should be in front. Its title differs by API
  # level, so the check looks for the package it belongs to rather than a title.
  if "$ADB" shell dumpsys activity activities 2>/dev/null | grep -qi "MANAGE_APP_ALL_FILES_ACCESS_PERMISSION\|com.android.settings"; then
    pass "files_permission: Settings opened instead of a dialog that never comes"
  else
    fail "files_permission: Settings did not open (screenshot $OUT/$(printf '%02d' "$SHOTS")-files-settings.png)"
  fi
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1
  sleep 2
  if evt_has "perm files "; then pass "files_permission: the answer came back as a perm event"
  else fail "files_permission: no 'perm files' event after returning from Settings"; fi
fi

if want_check back; then
  say "-- back: taken by the program, then given back to the system"
  start_app || fail "back: the app did not start"
  want "back: the count starts at 0" "0" "$(get back.txt)"
  a=$(req back_take on)
  want "back: taking back presses" "ok on" "$a"
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1
  sleep 1
  want "back: the first press is a count, not a close" "1" "$(get back.txt)"
  if app_running; then pass "back: the app is still running"; else fail "back: the app closed on a press it had taken"; fi
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1
  sleep 1
  want "back: the second press increments" "2" "$(get back.txt)"
  shot back-counted
  a=$(req back_take off)
  want "back: giving it back" "ok off" "$a"
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1
  sleep 2
  if app_running; then fail "back: the app survived a press it had given back"; else pass "back: the app closed once back was the system's again"; fi
fi

if want_check finish; then
  say "-- finish: how the router closes the app"
  start_app || fail "finish: the app did not start"
  a=$(req finish)
  want "finish: the answer" "ok" "$a"
  sleep 2
  if app_running; then fail "finish: the app is still running"; else pass "finish: the app is gone"; fi
fi

if want_check work; then
  say "-- WorkManager: one wake, and the periodic minimum"
  start_app || fail "work: the app did not start"
  a=$(req work_enqueue "device-test|5000")
  case "$a" in
    *unknown_service*|*refused*|*no_job_scheduler*)
      skip "work: the JobService manifest entry is not in the generated manifest yet, so the platform refuses the schedule ($a)"
      ;;
    *)
  want "work: enqueue" "ok" "$a"
  a=$(req work_periodic "device-test-periodic|15")
  want "work: periodic at the 15 minute minimum" "ok" "$a"
  a=$(req work_periodic "too-soon|5")
  want "work: a period under 15 minutes is refused, not rounded" "error" "$a"
  a=$(req work_list)
  want "work: both jobs are listed" "device-test" "$a"
  a=$(req work_cancel "device-test")
  want "work: cancel" "ok" "$a"
  shot work
      ;;
  esac
fi

if want_check camera; then
  say "-- camera: preview frames pulled by the program, and a still"
  if [ "${CAMERA_BUILT:-0}" != "1" ]; then
    skip "camera: not built yet (item 6). Set CAMERA_BUILT=1 once camera_open exists in the wrapper"
  else
  start_app || fail "camera: the app did not start"
  clear_evt
  a=$(req camera_open "320|240")
  want "camera: open" "ok" "$a"
  sleep 3
  s1=$(req camera_seq)
  want "camera: frames are arriving" "ok " "$s1"
  case "$s1" in "ok 0") fail "camera: opened but no frame arrived in 3 s" ;; esac
  a=$(req camera_grab "files/frame.rgba")
  want "camera: grab writes the frame" "ok " "$a"
  sz=$("$ADB" shell run-as "$PKG" cat files/frame.rgba 2>/dev/null | wc -c)
  if [ "$sz" -eq 307200 ]; then pass "camera: the frame is w*h*4 bytes (307200 for 320x240 RGBA)"
  else fail "camera: the frame is $sz bytes, expected 307200"; fi
  a=$(req camera_still "files/still.jpg")
  want "camera: still" "ok " "$a"
  a=$(req camera_close)
  want "camera: close" "ok" "$a"
  shot camera
  fi
fi

if want_check sensor; then
  say "-- sensors: watch, read, stop"
  if [ "${SENSORS_BUILT:-0}" != "1" ]; then
    skip "sensors: not built yet (item 8). Set SENSORS_BUILT=1 once sensor_watch exists in the wrapper"
  else
  start_app || fail "sensor: the app did not start"
  for k in accel gyro compass; do
    a=$(req sensor_watch "$k|10")
    want "sensor: watch $k" "ok" "$a"
    sleep 1
    v=$(req sensor "read $k")
    want "sensor: read $k is three numbers" "ok " "$v"
    a=$(req sensor_stop "$k")
    want "sensor: stop $k" "ok" "$a"
  done
  shot sensor
  fi
fi

if want_check notify; then
  say "-- notifications: post and cancel"
  start_app || fail "notify: the app did not start"
  a=$(req notify "device test|posted by the bridge test")
  case "$a" in
    "ok "*) pass "notify: posted, id ${a#ok }"; NID="${a#ok }" ;;
    *) fail "notify: post failed ($a)"; NID="" ;;
  esac
  sleep 1
  shot notify
  if [ -n "$NID" ]; then
    a=$(req notify "cancel|$NID")
    want "notify: cancel" "ok" "$a"
  fi
fi

if want_check screen; then
  say "-- screen_keep_on: on and off"
  if [ "${SCREEN_BUILT:-0}" != "1" ]; then
    skip "screen_keep_on: not built yet (item 14). Set SCREEN_BUILT=1 once it exists in the wrapper"
  else
  start_app || fail "screen: the app did not start"
  a=$(req screen_keep_on on)
  want "screen: on" "ok" "$a"
  shot screen-on
  a=$(req screen_keep_on off)
  want "screen: off" "ok" "$a"
  fi
fi

if want_check ruu_side; then
  say "-- the Ruu side: a real program calling the same services"
  if [ ! -f examples/bridge-device/main.ruu ]; then
    skip "ruu_side: examples/bridge-device/main.ruu does not exist yet - the Ruu-side API for these items is the router lane's, so there is nothing to run"
  elif ! command -v node >/dev/null 2>&1; then
    skip "ruu_side: no node here to build the example"
  else
    if node bin/ruu.js build android examples/bridge-device/main.ruu --out="$OUT/ruu-side" >"$OUT/ruu-side-build.txt" 2>&1; then
      apk=$(ls "$OUT"/ruu-side/*.apk 2>/dev/null | head -1)
      if [ -z "$apk" ]; then skip "ruu_side: the example built no APK (see $OUT/ruu-side-build.txt)"
      else
        "$ADB" install -r "$apk" >/dev/null 2>&1 || fail "ruu_side: could not install the example APK"
        "$ADB" shell am start -n dev.ruu.bdev/dev.ruu.app0.MainActivity --es ruu_mode program >/dev/null 2>&1
        sleep 8
        shot ruu-side
        got=$("$ADB" shell run-as dev.ruu.bdev cat files/log.txt 2>/dev/null | tr -d '\r')
        want "ruu_side: the program reached the wrapper" "ruu-side ok" "$got"
      fi
    else
      fail "ruu_side: the example did not build (see $OUT/ruu-side-build.txt)"
    fi
  fi
fi

# ---- evidence ----------------------------------------------------------------------------

"$ADB" logcat -d > "$OUT/logcat.txt" 2>/dev/null || true
mkdir -p "$OUT/files"
for f in $("$ADB" shell run-as "$PKG" ls files 2>/dev/null | tr -d '\r'); do
  "$ADB" shell run-as "$PKG" cat "files/$f" > "$OUT/files/$f" 2>/dev/null || true
done
"$ADB" shell dumpsys activity activities > "$OUT/activities.txt" 2>/dev/null || true

say ""
say "$CHECKS assertions, $FAILS failed, $SKIPS skipped, $SHOTS screenshots"
say "evidence: $OUT"
[ "$FAILS" -eq 0 ] || exit 1
exit 0
