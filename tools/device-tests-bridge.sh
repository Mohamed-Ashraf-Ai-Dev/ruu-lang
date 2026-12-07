#!/bin/bash
# Device tests for the wrapper's bridge surface: the services a Ruu program reaches through the
# channel. Run on a booted device or emulator with the debug APK installed.
#
#   PACKAGE=dev.ruu.bridgedevice bash tools/device-tests-bridge.sh
#
# Env:
#   PACKAGE      the installed package (default dev.ruu.bridgedevice, this lane's example)
#   OUT          where the evidence goes (default ./device-evidence)
#   ADB          adb to use (default: adb)
#   ONLY         space-separated check names to run, e.g. ONLY="notify screen" (default: all)
# Anything diagnostic goes to stderr, never stdout: req runs inside $( ), so a diagnostic line written
# to stdout becomes part of the answer the caller asserts against. That is what stopped run 47629699606.
#
#   RUU_DEVICE_TRACE  set to 1 to print every channel request and its answer (the id, the service,
#                the payload and what came back), which is what settles a mismatched answer from a
#                log instead of a re-run
#
# This lane's emulator draws a frame every ~5 s on the host's llvmpipe (the CI log prints "frame time: ... ms"). Two rules come from that and both are load-bearing here: no
# assertion may pass only because a frame came quickly, and a reply that carries no view data must
# not wait for the UI thread. A fixed sleep followed by one read measures the rasteriser.
#
# One PASS or FAIL line per assertion, and the exit status is non-zero if anything failed. Every
# check takes a screenshot. At the end logcat, the screenshots and the app's own files/ directory
# are written under $OUT, whether the run passed or failed, because the point of a failing run is
# the evidence.
#
# THREE RULES FOR EVERY READ THAT DECIDES A VERDICT (each one is a real red from this lane):
#   1. Read the thing it claims to read, by name, from where that thing lives. Not "a line that
#      mentions it": `dumpsys window | grep -m1 mCurrentFocus` read a stale WINDOW MANAGER LAST ANR
#      section and reported the launcher in all 32 lines of run 47792304857 while the activity dump
#      taken at the same instant named our activity in every field. That read is now the named field
#      of `dumpsys activity activities` (focused_window).
#   2. A check for the absence of something must not be answered by the thing you are leaving behind.
#      force-stop, kill, close and cancel all return before the effect has landed, so a read straight
#      after one is reading the old state. Run 47792304857's "the app did not start" came from a
#      pidof answered by the process the force-stop was still removing, one second before the app
#      answered its channel. The launch is now decided by the app answering (start_app), and the
#      process from before the force-stop is recorded so a launch can be told from its corpse.
#   3. A start probe is a positive signal from the app, never an absence from the system. A red that
#      could not look is a FAIL; declared non-coverage is unproven() or skip() with a reason.
#   4. A harness that reads a section must capture that document. Run 47792304857 decided 32 verdicts
#      from `dumpsys window` and kept no copy of it, so the launcher window id in those lines could not
#      be checked then or now, and the mechanism had to be instrumented after the fact (focus_probe).
# When a read is ambiguous (the same field in more than one section with different values) the honest
# answer is the empty one or a skip that says so, never a guess at which section was live.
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

# The device job exports RUU_DEVICE_PACKAGE, RUU_DEVICE_APK and RUU_DEVICE_OUT; PACKAGE, APK and OUT
# stay as the hand-run spellings. Everything this script writes goes under OUT, so a run's screenshots
# and logs land in the uploaded artifact instead of next to it.
PKG="${RUU_DEVICE_PACKAGE:-${PACKAGE:-dev.ruu.bridgedevice}}"
APK="${RUU_DEVICE_APK:-${APK:-}}"
OUT="${RUU_DEVICE_OUT:-${OUT:-$PWD/device-evidence}}"
ADB="${ADB:-adb}"
ONLY="${ONLY:-}"

# The one package this script knows how to drive. The job installs one APK and runs every lane's
# script against it, so a run dispatched for another lane has to say so once and stop, rather than
# fail a hundred assertions about an app it was never written for.
EXPECT_PKG="dev.ruu.bridgedevice"

SHOTS=0
FAILS=0
CHECKS=0
# How many launches needed a second attempt. Counted, not swallowed: a retry that hides a
# systematically slow launch turns a finding into a silence, so the number is in every summary.
SLOW_LAUNCHES=0
# A suite that stops early must not look like a partial pass. Run 47630288756 ended at 26 PASS with no
# summary line at all, and a reader has no way to tell that from a run that finished - the numbers look
# like a suite with nothing wrong in it. This trap prints what actually happened and exits non-zero.
# Every counter the trap below prints is initialised BEFORE the trap is installed. The trap reads
# SKIPS and UNPROVEN, and with set -u an exit that arrived before those were assigned would have
# killed the one line that says a run stopped early - the line this trap exists to print.
SKIPS=0
UNPROVEN=0
# Verdicts this stage has recorded (pass, fail, unproven). A skip does not move it: a picture is
# only evidence of a stage that has said something about itself, and a skip says nothing about it.
VERDICTS=0
SECTION_VERDICTS=0
SUMMARY_PRINTED=0
on_exit() {
  rc=$?
  if [ "$SUMMARY_PRINTED" -ne 1 ]; then
    say ""
    say "STOPPED EARLY: the suite never reached its own summary (exit $rc after $CHECKS assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven). This run did NOT finish - read it as a failure, not as a partial pass."
  fi
  exit "$rc"
}
trap on_exit EXIT
# The request id, kept in a file rather than in a variable: every caller runs req in a command
# substitution, which is a subshell, so an increment inside req was thrown away and every request
# carried the same id. The harness then read the previous answer as this request's answer - the
# clipboard read-back was reported as "ok set", which is the setter's reply - and a slow app could
# not be told from a fast one. $$ survives a command substitution, so the file is shared by every
# call in this run and by no other.
ID=100
IDF="${TMPDIR:-/tmp}/ruu-devtests-reqid.$$"
printf '%s' "$ID" >"$IDF"
# req runs inside $( ) at every call site, so the ID it computes never reaches this shell: the ID here
# stays 100 for the whole run. These two files are how a caller learns the id a request actually used
# and whether that request was still in the single slot when the wrapper answered it.
REQF="${TMPDIR:-/tmp}/ruu-devtests-reqlast.$$"
HELDF="${TMPDIR:-/tmp}/ruu-devtests-reqheld.$$"
: >"$REQF"
: >"$HELDF"
trap 'rm -f "$IDF" "$REQF" "$HELDF"' EXIT
req_id() { cat "$REQF" 2>/dev/null; }
req_held() { cat "$HELDF" 2>/dev/null; }
# req_slot <label>: did the wrapper read OUR request, or did something else own the slot? Run
# 47655376338 lost five requests this way: the app's program writes its own requests to chan_req.txt,
# and when it wins, the answer the harness reads belongs to another caller and ours was never seen.
req_slot() {
  case "$(req_held)" in
    yes) pass "$1: the wrapper read our request (chan_req.txt still held $(req_id) when the answer came)" ;;
    *) fail "$1: the request slot was overwritten before the wrapper answered ($(req_held)), so the answer above is not ours" ;;
  esac
}

mkdir -p "$OUT"
say() { printf '%s\n' "$*"; }
pass() { CHECKS=$((CHECKS+1)); VERDICTS=$((VERDICTS+1)); say "PASS  $*"; }
# A red about the channel, not the screen: the app was asked and did not answer. This one never
# becomes a skip. Which window held the focus cannot explain a request that got no answer, and the
# guard that turned these into skips hid a real harness defect twice (run 47635794368: two
# sensor_watch requests a program inside the app took out from under the harness read as "not in
# front"). The channel files go in the line, because that is where the answer would have been.
fail_no_answer() { # fail_no_answer <what>
  CHECKS=$((CHECKS+1)); FAILS=$((FAILS+1)); say "FAIL  $*"
  say "      chan_last: $(get chan_last.txt 2>/dev/null | head -c 40) | chan_req: $(get chan_req.txt 2>/dev/null | head -c 60) | chan_resp: $(get chan_resp.txt 2>/dev/null | head -c 80)"
  "$ADB" shell dumpsys activity activities > "$OUT/fail-$(printf '%02d' "$FAILS")-activities.txt" 2>/dev/null || true
}

fail() { # fail <what>
  # A red that says the app never answered is never a skip, whatever the screen was showing.
  # "did not start" belongs here too: a launch that timed out is the app not answering, and the
  # window in front cannot explain it. Run 47644312794 skipped `finish` and `location` for it.
  case "$1" in
    *timeout*|*"answered nothing"*|*"no answer"*|*"did not start"*) fail_no_answer "$1"; return ;;
  esac
  # An assertion that could not be evaluated is not an assertion that passed, and it is not a
  # skip either. This block used to turn "our activity is not in front" and "another window holds
  # input focus" into SKIP, and run 47769619170 (main 8af912c6, 1 of 5) showed the cost: the ruu_side
  # program stopped after step 14, the launcher came to the front, and eleven assertions became
  # SKIP while the job went GREEN. A skip is for something declared before the run (unproven() and
  # a direct skip() with a reason), never for "I could not look". So a red that arrives while
  # another window is in front is still a FAIL; the line names the window so a person can tell a
  # product defect from a harness that lost the screen, and the stack is captured either way.
  local top; top=$(top_activity)
  local fw; fw=$(focused_window)
  local why=""
  case "$top" in
    *"$PKG"*) ;;
    *) why=" [could not be evaluated, $PKG was not in front: ${top:-no resumed activity}]" ;;
  esac
  case "$fw" in
    ""|*"$PKG"*) ;;
    *) why="$why [input focus was not $PKG, it was: $fw]" ;;
  esac
  CHECKS=$((CHECKS+1)); FAILS=$((FAILS+1)); VERDICTS=$((VERDICTS+1)); say "FAIL  $*$why"
  "$ADB" shell dumpsys activity activities > "$OUT/fail-$(printf '%02d' "$FAILS")-activities.txt" 2>/dev/null || true
  say "      in front: ${top:-unknown} (stack captured in fail-$(printf '%02d' "$FAILS")-activities.txt)"
  focus_probe "fail-$(printf '%02d' "$FAILS")"
}
# A check that ran and cannot prove what it looks like it proves on this runtime: counted apart from
# PASS, because an unproven assertion that reads like a pass is worse than no assertion.
unproven() { CHECKS=$((CHECKS+1)); UNPROVEN=$((UNPROVEN+1)); VERDICTS=$((VERDICTS+1)); say "UNPROVEN  $*"; }
# Not built yet, or blocked on something outside this file. A skip names the reason, because a red
# run caused by work we have not done yet hides a real regression behind it.
# A skip is declared before the run or because the image cannot answer it. It is not a verdict
# about this stage, so it does not count towards VERDICTS: a stage whose only line is a skip has
# said nothing about itself, and a picture taken there is an earlier stage's screen with this
# name on it.
skip() { CHECKS=$((CHECKS+1)); SKIPS=$((SKIPS+1)); say "SKIP  $*"; }

want() { # want <what> <substring> <got>
  # Three failures that read differently on purpose, because they send you to different places. "The
  # app answered nothing" is a wrapper or a launch; "the app answered the wrong thing" is the wrapper's
  # logic; "the answer carried more than one line" is the harness capturing something that was not an
  # answer. Run 47629699606 collapsed the last case into the first and printed "no version answer" for
  # an answer that was there, which cost a whole suite.
  case "$3" in
    # A diagnostic line in front of the answer is neither an answer nor a wrong answer: the wrapper
    # never writes leading whitespace, so if there is some, something else wrote into the capture.
    " "*|$'\t'*) fail "$1: the answer starts with whitespace, so something was written in front of it (got '$(printf '%s' "$3" | head -c 160)')" ;;
    *"$2"*) pass "$1" ;;
    "") fail_no_answer "$1: the app answered nothing at all (no chan_resp line - this is not a wrong answer)" ;;
    timeout) fail_no_answer "$1: the app never answered inside the bound (timeout)" ;;
    *$'\n'*) fail "$1: the answer carried more than one line, so it is not one answer (wanted '$2', got '$(printf '%s' "$3" | tr '\n' '|')')" ;;
    *) fail "$1 (wanted '$2', got '$3')" ;;
  esac
}

section() { # section <what>: the header, plus which window is in front before anything is asserted
  say "-- $*"
  say "   in front: $(top_activity)"
  # The verdict count when this stage starts, so a screenshot can require that the stage has already
  # said something about itself before the picture is allowed to count as evidence for it.
  SECTION_CHECKS=$CHECKS
  SECTION_VERDICTS=$VERDICTS
  # Reset per stage: a stage whose evidence IS another app's window sets this to 1 just before its
  # picture, and the next stage must not inherit it.
  STAGE_EVIDENCE_FOREIGN=0
  local fw; fw=$(focused_window)
  case "$fw" in
    ""|*"$PKG"*) ;;
    *) say "   input focus is elsewhere: $fw" ;;
  esac
}

# Is this picture byte-identical to ANY earlier one, not only the one before it? Prints the name of
# the first match and returns 0. The old gate compared a shot with the previous file only, so a
# screen that came back (the idle black frame) passed as "changed" every time the stage before it
# had drawn something else. Run 47769596135: 01-save-dialog, 03-files-settings and 06-back-counted
# are one image, and it is also screenshots/after-launch.png, the app before any stage ran.
seen_before() { # seen_before <png>
  local f=$1 other
  for other in "$OUT"/screenshots/after-launch.png "$OUT"/[0-9]*.png; do
    [ -s "$other" ] || continue
    [ "$other" = "$f" ] && continue
    if cmp -s "$f" "$other"; then basename "$other"; return 0; fi
  done
  return 1
}
ensure_focus() { # ensure_focus <name>: our app must hold input focus before a picture
  # A picture is evidence of what THIS app showed, so the window that holds input focus has to be
  # ours. Run 47782284532 (v2, b8a046af) failed five shot checks whose own message said input focus
  # was another window's: the pictures were of that window. Dismissing once covers the common case,
  # a system dialog or the launcher sitting on top. The app is deliberately not relaunched: am start
  # on a live activity delivers onNewIntent, which can move a program stage on, and that would be a
  # second defect introduced by the guard for the first.
  FOCUS_LAST=$(focused_window)
  case "$FOCUS_LAST" in ""|*"$PKG"*) return 0 ;; esac
  if [ "${STAGE_EVIDENCE_FOREIGN:-0}" = 1 ]; then
    # This stage's evidence IS the foreign window: the SAF dialog for save_document, the picker for
    # pick. Run 47800371376 photographed `pick` after this function had sent BACK to the picker
    # itself - "focus: Window{9a98d50 ... PickActivity} had input focus; sending BACK once to dismiss
    # it" - so the gate destroyed the evidence and then reported that the screen never became one no
    # earlier picture shows. The window is left alone, and its name goes in the log so the picture is
    # labelled with what it shows.
    say "   focus: $FOCUS_LAST is this stage's evidence, so it is not dismissed"
    return 0
  fi
  say "   focus: $FOCUS_LAST had input focus; sending BACK once to dismiss it"
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1 || true
  sleep 1
  FOCUS_LAST=$(focused_window)
  case "$FOCUS_LAST" in ""|*"$PKG"*) return 0 ;; esac
  say "   focus: still $FOCUS_LAST after dismissing"
  return 1
}

shot() { # shot <name>
  SHOTS=$((SHOTS+1))
  local file prev dup
  file="$OUT/$(printf '%02d' "$SHOTS")-$1.png"
  # The previous shot, taken before this one exists. Numbering is zero-padded, so lexical order is
  # capture order.
  prev=$(ls "$OUT"/*.png 2>/dev/null | tail -1)
  if ! ensure_focus "$1"; then
    fail "shot $1: dev.ruu.bridgedevice does not hold input focus (${FOCUS_LAST:-nothing}), so a picture here would be another window's"
    return 0
  fi
  "$ADB" exec-out screencap -p > "$file" 2>/dev/null || true
  # A screenshot identical to the one before it is evidence of nothing, and worse than no
  # screenshot because it looks like proof: run 47621934182's artifact had fourteen files, seven
  # distinct images, and five stages sharing one black frame. If the stage's own log line had not
  # appeared when this was taken, that is the finding, and it has to be reported as one.
  dup=$(seen_before "$file") && [ -s "$file" ] && \
    fail "shot $1: byte-identical to $dup, an earlier picture, so it shows nothing about this stage - either the stage's own evidence had not appeared when it was taken, or this stage draws nothing and should be a no_shot with its reason"
}

# A stage's screenshot is only evidence of that stage once the stage has said something about itself
# and the screen has actually moved. Both halves, in that order: the line proves the stage happened,
# the picture proves what it looked like. shot() keeps its own compare against the previous file as
# the backstop, because comparing only catches staleness when the screen differs from the last one.
shot_when() { # shot_when <name>
  local name=$1 i=0 prev probe
  if [ "${VERDICTS:-0}" -le "${SECTION_VERDICTS:-0}" ]; then
    fail "shot $name: this stage has not recorded a verdict yet (a skip is not a verdict), so a screenshot now would be the previous stage's screen"
    return 0
  fi
  prev=$(ls "$OUT"/*.png 2>/dev/null | tail -1)
  if ! ensure_focus "$name"; then
    fail "shot $name: dev.ruu.bridgedevice does not hold input focus (${FOCUS_LAST:-nothing}), so the screen being polled is not this app's"
    return 0
  fi
  probe="$OUT/.probe.png"
  while [ "$i" -lt 20 ]; do
    "$ADB" exec-out screencap -p > "$probe" 2>/dev/null || true
    if [ -s "$probe" ] && ! seen_before "$probe" >/dev/null; then break; fi
    sleep 0.5; i=$((i+1))
  done
  rm -f "$probe"
  if [ "$i" -ge 20 ]; then
    fail "shot $name: the screen never became one no earlier picture shows after this stage's verdict, so the picture would be an earlier stage's and not this one's"
  fi
  shot "$name"
}

# A stage whose calls do not draw has no screen of its own: the work, camera, sensor, notify and
# screen-on stages answer over the channel and change nothing on the display, and the Ruu-side
# program prints instead of drawing. Taking a screenshot there produced an image identical to the
# previous stage's, which looks like proof of this stage and is proof of nothing - run 47690519252
# showed six of them, identical on every green run this suite has ever had.
#
# So those stages get this instead: the verdict gate still applies, the screen is still read, and the
# assertion is inverted to the true one - a stage that does not draw must leave the screen alone. If
# the screen does change, that is a finding and it fails here. No picture is written, because a
# picture nobody can tell apart from its predecessor is the thing being fixed.
no_shot() { # no_shot <name> <why this stage cannot change the screen>
  local name=$1 why=$2 prev probe
  if [ "${VERDICTS:-0}" -le "${SECTION_VERDICTS:-0}" ]; then
    fail "shot $name: this stage has not recorded a verdict yet (a skip is not a verdict), so a screenshot now would be the previous stage's screen"
    return 0
  fi
  prev=$(ls "$OUT"/*.png 2>/dev/null | tail -1)
  if ! ensure_focus "$name"; then
    fail "shot $name: dev.ruu.bridgedevice does not hold input focus (${FOCUS_LAST:-nothing}), so whether this stage changed the screen cannot be read"
    return 0
  fi
  probe="$OUT/.probe.png"
  "$ADB" exec-out screencap -p > "$probe" 2>/dev/null || true
  if [ ! -s "$probe" ]; then
    fail "shot $name: the screen could not be read, so whether this stage changed it is unknown"
    rm -f "$probe"
    return 0
  fi
  if [ -n "$prev" ] && [ -s "$prev" ] && ! cmp -s "$probe" "$prev"; then
    fail "shot $name: the screen changed during a stage that does not draw ($why), so this stage is putting something on the display that the check did not expect"
    rm -f "$probe"
    return 0
  fi
  rm -f "$probe"
  pass "shot $name: no screenshot, because $why - the screen is unchanged, and the answers above are this stage's evidence"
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

req() { # req <service> <payload> [seconds] -> the answer without the id ("ok ..." / "error ..." / timeout)
  # The wait has to be longer than the wrapper's own bound for that service, or the check measures
  # the harness instead of the app: a slow camera open that the app was still working on reads as
  # "timeout" and looks like a broken feature. 10 s default; camera open asks for more.
  local svc="$1" payload="${2:-}" secs="${3:-10}" i=0 n r
  n=$((secs * 4))
  ID=$(( $(cat "$IDF" 2>/dev/null || echo 100) + 1 ))
  printf '%s' "$ID" >"$IDF"
  printf '%s' "$ID" >"$REQF"
  : >"$HELDF"
  put chan_req.txt "$ID $svc $payload"
  while [ "$i" -lt "$n" ]; do
    sleep 0.25
    r=$(get chan_resp.txt)
    case "$r" in
      "$ID "*)
        ans="${r#"$ID "}"
        held=$(get chan_req.txt | head -c 64)
        case "$held" in
          "$ID "*) printf 'yes' >"$HELDF" ;;
          *) printf 'no (%s)' "$held" >"$HELDF" ;;
        esac
        # On stderr, not stdout: req runs inside $( ) at every call site, so a trace line written to
        # stdout becomes part of the answer and the caller then asserts against it. Run 47629699606
        # lost its whole suite that way - the version check read the trace text as the answer and
        # reported "no version answer" for an answer that was right there.
        if [ -n "${RUU_DEVICE_TRACE:-}" ]; then say "   chan $ID $svc $payload -> $ans" >&2; fi
        printf '%s' "$ans"; return 0 ;;
    esac
    i=$((i+1))
  done
  if [ -n "${RUU_DEVICE_TRACE:-}" ]; then
    say "   chan $ID $svc $payload -> timeout (chan_resp.txt was: $(get chan_resp.txt | tail -c 80))" >&2
  fi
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

# The program started (it printed a step line) and the app process is gone: that is a crash, and the
# crash lines are the evidence. Prints them and returns 0; returns 1 while the process lives or
# before the program printed anything. Run 47769619170 (main 8af912c6, 1 of 5): pid 9450 took a
# SIGSEGV on its ruu-cam thread inside libjavacore.so two milliseconds before step 14 printed, the
# script then waited the full 60 s for a last line a dead process could not print, and eleven
# assertions read as SKIP. A dead process is a FAIL with its own cause, found in seconds.
program_died() { # program_died <logcat file the program writes to> [marker the program prints per step]
  grep -aq "${2:-bridge-device: step }" "$1" 2>/dev/null || return 1
  # Three reads one second apart, and any one of them finding the process settles it as alive: one
  # empty pidof is "the system reported nothing", which run 47792304857 showed is not the same as
  # "the process is gone" (start_app read it that way and failed a live app in one second).
  app_running && return 1
  sleep 1; app_running && return 1
  sleep 1; app_running && return 1
  "$ADB" logcat -d 2>/dev/null | grep -a -E 'reverting to SIG_DFL|segfault at|Fatal signal|FATAL EXCEPTION|Process '"$PKG"' .*has died' | tail -4 | tr '\n' '|'
  return 0
}

# Which activity Android has in front, as "package/class" or empty. A check that asserts while a
# system dialog or another app is on top is measuring that window, not ours: the app is alive, its
# process is up, and every assertion after it is about the wrong screen.
focused_window() { # the window that has input focus right now, or empty
  # The resumed activity and the focused window are not the same thing. Run 47632425998 measured a
  # device where `Application Not Responding: com.google.android.apps.nexuslauncher` held input focus
  # for the whole lane while our activity was still topResumed: every back press went to that dialog,
  # Settings never opened, and the harness read all of it as the app misbehaving. The stack says what
  # is resumed; this says where the keys and taps actually go.
  #
  # WHAT THIS FIX IS AND IS NOT PROVEN TO DO. Run 47800371376 captured `dumpsys window` at six
  # instants (focus-*-sections.txt) and the defect it was written for did not appear: every capture
  # has ONE mCurrentFocus line, in "WINDOW MANAGER DISPLAY CONTENTS", and the "WINDOW MANAGER LAST ANR"
  # section - which is the first section of the dump - reads "<no ANR has occurred since boot>". No
  # capture names the launcher in the old read. So neither "a stale LAST ANR section ahead of the live
  # one" nor "a single live line naming the launcher" was established; the 32 launcher lines of run
  # 47792304857 remain unexplained, because that run kept no `dumpsys window`. The condition set for
  # reverting this reader - a capture showing a stale LAST ANR section ahead of the live one, or a
  # single live line naming the launcher - is not met, so it stays in as a correctness improvement that
  # is UNPROVEN against its motivating run: it agrees with the old read in 5 of 6 captures, and in the
  # sixth the old read said `null` while the activity dump named the picker. Do not describe it as a
  # fix for the 32 lines until a capture shows that dump.
  #
  # Read from `dumpsys activity activities` and the field by name. It was the first `mCurrentFocus`
  # line of `dumpsys window`, a document with more than one section that can carry the line. Run
  # 47792304857 read the launcher, window id 6a67851, in all 32 "input focus is elsewhere" lines
  # while fail-05-activities.txt, taken at one of those failures, named our activity in every field
  # (topResumedActivity, ResumedActivity, mCurrentFocus, mFocusedApp, mFocusedWindow) and the app
  # answered its channel throughout. A harness read that decides a verdict names the section it
  # read from, never the first line that matched. Here the section is the one `dumpsys activity
  # activities` prints for the live window state; `null` (a transition) reads as empty, as before.
  "$ADB" shell dumpsys activity activities 2>/dev/null | tr -d '\r' \
    | sed -n -E 's/^[[:space:]]*mCurrentFocus=//p' | head -1 | sed -E 's/^null$//'
}

# The first-match read the guard used to make, kept ONLY so the probe below can show, at the same
# instant, what each reader says. Nothing decides a verdict from it.
focused_window_first_match() {
  "$ADB" shell dumpsys window 2>/dev/null | grep -m1 'mCurrentFocus' | sed -E 's/.*mCurrentFocus=//' | tr -d '\r'
}

# Capture at one instant, for the evidence: every mCurrentFocus line in `dumpsys window` with the
# section it sits in and its line number (the mechanism, not a belief about it), what the old
# first-match read and the live read say, and the named fields of the activity dump. The full window
# dump is kept for the first three probes only.
FOCUS_PROBES=0
focus_probe() { # focus_probe <label>
  local f="$OUT/focus-$1-sections.txt" w="$OUT/focus-$1-window.txt"
  FOCUS_PROBES=$((FOCUS_PROBES+1))
  "$ADB" shell dumpsys window 2>/dev/null | tr -d '\r' > "$w.tmp" || true
  {
    echo "probe $1: mCurrentFocus lines in dumpsys window, with the section header above each"
    awk '/^WINDOW MANAGER /{sec=$0} /mCurrentFocus/{printf "line %d [%s]: %s\n", NR, sec, $0}' "$w.tmp"
    echo "first-match read (old guard): $(grep -m1 mCurrentFocus "$w.tmp" | sed -E 's/.*mCurrentFocus=//')"
    echo "live read (focused_window):   $(focused_window)"
    "$ADB" shell dumpsys activity activities 2>/dev/null | tr -d '\r' \
      | grep -E '^[[:space:]]*(topResumedActivity|ResumedActivity:|mCurrentFocus|mFocusedApp|mFocusedWindow)' | cut -c1-200
  } > "$f" 2>&1
  if [ "$FOCUS_PROBES" -le 3 ]; then mv "$w.tmp" "$w"; else rm -f "$w.tmp"; fi
}

top_activity() {
  # The field by name: topResumedActivity is the activity that has the top of the focused display.
  # ResumedActivity (one per root task) is the fallback only when the dump has no topResumedActivity,
  # so the answer never depends on which of several matching lines came first.
  local dump line
  dump=$("$ADB" shell dumpsys activity activities 2>/dev/null)
  line=$(printf '%s\n' "$dump" | grep -m1 -E '^[[:space:]]*topResumedActivity=')
  [ -n "$line" ] || line=$(printf '%s\n' "$dump" | grep -m1 -E '^[[:space:]]*mResumedActivity|^[[:space:]]*ResumedActivity')
  printf '%s\n' "$line" | sed -E 's/.*ActivityRecord\{[^ ]+ [^ ]+ ([^ }]+).*/\1/' | tr -d '\r'
}

dialog_in_front() { # dialog_in_front: is the system's SAF picker the resumed activity?
  "$ADB" shell dumpsys activity activities 2>/dev/null | grep -qi "documentsui"
}

front_is_ours() { # front_is_ours: is our activity the one in front?
  case "$(top_activity)" in
    *"$PKG"*) return 0 ;;
  esac
  return 1
}

start_app() { # start_app [extra...]: an idle app, not program mode
  # Program mode runs the example, which calls the same channel through the same chan_req.txt. Two
  # writers on one request file is a race these checks would lose, so the service checks drive an
  # app that is open and idle, and the one check that needs the program starts it itself.
  #
  # This used to launch with no extras, which is not the idle app this comment describes: the
  # wrapper's autoMode() answers "program" when no stage was asked for on a build without the report
  # gate, so the app autoran the example and the race above was live. Run 47623711598 lost it at the
  # first check - the version request was overwritten by the program's own call before the wrapper
  # read it, so the answer never existed and the check reported a timeout - and the run stopped
  # there, having proved nothing about anything. "library" is the wrapper's own stage for loading
  # the library and running nothing, which is the idle app the service checks want.
  "$ADB" shell am force-stop "$PKG" >/dev/null 2>&1
  # Clear the two channel files before the launch. The wrapper re-reads chan_req.txt at init and runs
  # whatever it finds, so a request left there by an earlier lane - or by the program - is executed
  # again by the fresh instance. Run 47630288756 lost the whole suite to exactly that: the app came
  # back, re-ran a stale `rec` request left by the program, wedged its channel thread on the recording
  # and never answered another request, and the trace showed chan_resp.txt frozen on that old answer
  # while requests 103 to 116 timed out behind it. Clearing here is not a workaround for a harness
  # problem: the wrapper's re-execution on init is a defect in its own right and is being fixed
  # separately. This just stops a stale file from deciding what a lane tests.
  put chan_req.txt ""
  put chan_resp.txt ""
  # Clear the apps a previous lane left in front. The picker, Settings and Chrome's first-run wizard
  # each own a task that stays above ours, so the next lane's launch does not put our activity in
  # front and every assertion in it measures that window instead: run 47634655714 opened with
  # com.android.documentsui.picker.PickActivity in front and its first four checks skipped for it.
  # `am force-stop` returns before the process is dead, so a fire-and-forget stop here leaves the
  # foreign app able to hold input focus while the launch below is decided. Each one is recorded and
  # waited out, bounded, and one that will not leave is said out loud, because the next stage's focus
  # read depends on it.
  local foreign fpid fi
  for foreign in com.android.documentsui com.android.settings com.android.chrome com.android.intentresolver; do
    fpid=$("$ADB" shell pidof "$foreign" 2>/dev/null | tr -d '\r ')
    [ -z "$fpid" ] && continue
    "$ADB" shell am force-stop "$foreign" >/dev/null 2>&1
    fi=0
    while [ "$fi" -lt 20 ]; do
      sleep 0.25
      [ "$("$ADB" shell pidof "$foreign" 2>/dev/null | tr -d '\r ')" != "$fpid" ] && break
      fi=$((fi+1))
    done
    [ "$fi" -ge 20 ] && say "   note: $foreign (pid $fpid) was still running 5 s after force-stop, so it may still hold focus when the launch below is decided"
  done
  # --es ruu_mode library is the whole point of the comment above, and it was missing here: without a
  # stage the wrapper's autoMode() answers "program", the app autoruns the example, and the example's
  # bridge calls go through the same chan_req.txt and chan_resp.txt this harness writes. Run
  # 47635794368 lost `sensor: watch proximity` and `sensor: an unknown kind` to that: chan_resp.txt
  # held a program-format answer (<epochms>.<n> ok closed) while both requests got nothing, and the
  # focus guard then reported them as "not in front" because the program's activity had gone.
  # Two attempts, not one, and the second one is reported. Run 47644312794 lost `finish` and
  # `location` to a launch that took longer than the 10 s wait while the launcher's ANR window was
  # eating the emulator: the very next line of that run showed the app in front, one second after the
  # wait gave up. A slow launch is not a launch that failed, so it gets one more try - but the number
  # of launches that needed it goes in the summary, because a launch that is slow every time is a
  # finding about the device, not a flake to retry away.
  # The probe is a POSITIVE signal from the app: it answers a ping on its own channel. It used to be
  # `pidof` answering, which is an absence test: pidof printing nothing says the system did not report
  # a process, not that the app is not there. Run 47792304857 reported "the app did not start" for
  # `back` and for `finish` in one second each with the app alive - the next line of each showed the
  # channel answering (chan 116 back_take, chan 118 finish) and the logcat has no FATAL, SIGSEGV,
  # tombstone, "has died", "Force finishing" or ANR. A dead process cannot answer a channel, so an
  # answered ping is proof of life, and it is the only thing that can pass the start.
  #
  # Two other things are true of this launch and were not handled. `am force-stop` is a binder call
  # that returns before the process is dead, so a poll straight after it is answered by the process
  # being left behind. And a second poll after the loop has already decided is a second question with
  # a different answer: the decision is taken once, here, and the failure names its own stage, because
  # "the app did not start" and "the app is up but silent" send a reader to different places.
  local attempt=0 i probe_tries=$(( ${RUU_START_PROBE_S:-10} / 2 )) old_pid pid
  START_WHY=""
  # The process from before the force-stop, so a launch can be told from the corpse of the last one.
  old_pid=$("$ADB" shell pidof "$PKG" 2>/dev/null | tr -d '\r ')
  if [ -n "$old_pid" ]; then
    # Wait for the old process to actually leave before launching: the absence is polled for a bounded
    # time, not assumed from force-stop returning.
    i=0
    while [ "$i" -lt 20 ]; do
      sleep 0.25
      pid=$("$ADB" shell pidof "$PKG" 2>/dev/null | tr -d '\r ')
      [ "$pid" != "$old_pid" ] && break
      i=$((i+1))
    done
    if [ "$pid" = "$old_pid" ]; then
      START_WHY="the process from before the force-stop (pid $old_pid) was still the one pidof answered after 5 s; the launch did not begin"
      say "   start_app: $START_WHY"
      return 1
    fi
  fi
  while [ "$attempt" -lt 2 ]; do
    "$ADB" shell am start -n "$PKG/dev.ruu.app0.MainActivity" --es ruu_mode library "$@" >/dev/null 2>&1
    i=0
    while [ "$i" -lt "$probe_tries" ]; do
      case "$(req ping start-probe 2)" in
        "ok "*)
          # An answer is proof of life, but not yet proof of THIS launch: the process the force-stop
          # was meant to remove can still be alive and answering. Accept only when pidof does not name
          # it any more, or when there was no such process to begin with.
          pid=$("$ADB" shell pidof "$PKG" 2>/dev/null | tr -d '\r ')
          if [ -z "$old_pid" ] || [ "$pid" != "$old_pid" ]; then break 2; fi ;;
      esac
      i=$((i+1))
    done
    attempt=$((attempt+1))
    if [ "$attempt" -lt 2 ]; then
      SLOW_LAUNCHES=$((SLOW_LAUNCHES+1))
      say "   note: launch attempt 1 got no channel answer in ${RUU_START_PROBE_S:-10} s (pidof: $("$ADB" shell pidof "$PKG" 2>/dev/null | tr -d '\r ')); force-stopping and starting it once more"
      "$ADB" shell am force-stop "$PKG" >/dev/null 2>&1
      i=0
      while [ "$i" -lt 20 ]; do
        sleep 0.25
        [ -z "$("$ADB" shell pidof "$PKG" 2>/dev/null | tr -d '\r ')" ] && break
        i=$((i+1))
      done
    fi
  done
  if [ "$attempt" -ge 2 ]; then
    pid=$("$ADB" shell pidof "$PKG" 2>/dev/null | tr -d '\r ')
    if [ -n "$pid" ] && [ "$pid" != "$old_pid" ]; then
      START_WHY="the app process is up (pid $pid) but did not answer a ping on its channel in two launches"
    elif [ -n "$pid" ]; then
      START_WHY="pidof still answers the process from before the force-stop (pid $pid) after two launches"
    else
      START_WHY="no channel answer in two launches and pidof reports no process for $PKG"
    fi
    say "   start_app: $START_WHY"
    return 1
  fi
  # The process being alive is not the app being on screen: a dialog or another activity left over
  # from an earlier check can be in front, and every assertion after this one would measure it.
  local j=0
  while [ "$j" -lt 10 ]; do
    front_is_ours && break
    sleep 0.3; j=$((j+1))
  done
  sleep 1
  return 0
}

# start_app_idle: kept as the name the version check calls. Every service check launches idle now,
# because "library" is the wrapper's stage for loading the library and running nothing, and anything
# else shares the request file. Run 47624884531 proved library mode answers the whole service list.
#
# The reason it was once kept to one call site does not apply any more: in that run the app was
# already up, `am start` delivered onNewIntent to a live activity and autoMode() never re-read the
# stage, so no program started. start_app force-stops first, so every launch is a fresh process that
# does read its stage. The program lane does its own force-stop and its own `--es ruu_mode program`.
start_app_idle() { # kept as the name the version check calls; start_app is the idle launch now
  start_app
}

# ---- what this run is testing ------------------------------------------------------------

say "package under test: $PKG"
say "this script drives:  $EXPECT_PKG (the bridge demo)"
say "evidence goes to:    $OUT"
[ -n "$APK" ] && say "apk from the job:    $APK"
if [ "$PKG" != "$EXPECT_PKG" ]; then
  # One line, then stop: the job dispatched this script against another lane's app.
  skip "package: the dispatch set RUU_DEVICE_PACKAGE=$PKG, and this script only drives $EXPECT_PKG - run this lane's script against its own app"
  say ""
  say "$CHECKS assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven, 0 screenshots"
  say "nothing was driven: the package does not match"
  exit 0
fi

# ---- checks ------------------------------------------------------------------------------

if want_check version; then
  section "which wrapper is on the device"
  # Before any check: a run that talks to a different build answers everything plausibly and proves
  # nothing. The reply lists the services this build has, so the one that matters is named.
  if ! start_app_idle; then
    fail "version: the app did not start"
  else
    v=$(req version)
    case "$v" in
      "ok "*) pass "version: the wrapper answered ($v)" ;;
      # Say what came back, visibly and with a line count, so "no answer" and "an answer with
      # something in front of it" cannot be confused again.
      *) fail "version: no version answer (got $(printf '%s' "$v" | wc -l | tr -d ' ') line(s), first 160 chars: [$(printf '%s' "$v" | head -c 160)])"; v="" ;;
    esac
    if [ -n "$v" ]; then
      case "$v" in
        *work_list*) pass "version: this build has the work_* services the checks drive" ;;
        *) fail "version: this build has no work_list, so it is not the build these checks were written for ($v)" ;;
      esac
      case "$v" in
        *camera*) pass "version: this build has the camera service" ;;
        *) fail "version: this build has no camera service ($v)" ;;
      esac
      # The services the hardware checks below drive, named one at a time. rec was missing from this
      # list for a while and from SERVICES too, and a wrapper without it answers "unknown_service"
      # for the mic, which reads on a device as a broken microphone rather than a missing build.
      for svc in sensor_watch sensor sensor_stop camera gps rec vibrate battery net clipset clipget notify pick; do
        case " $v " in
          *" $svc "*) pass "version: this build has $svc" ;;
          *) fail "version: this build has no $svc ($v)" ;;
        esac
      done
    fi
    # The identity goes into the evidence, so a run can be checked against the build it claims, and
    # the APK's own hash is read off the device and compared with what the wrapper reports: a run
    # that cannot say which bytes it tested is a run whose failures cannot be argued about.
    # The base APK by name, not the first line: `pm path` prints one line per split, and the hash
    # that identifies the build is the base one. If the dump names no base, a single line is taken and
    # a split-only answer is left empty rather than guessed at.
    apkpaths=$("$ADB" shell pm path "$PKG" 2>/dev/null | tee "$OUT/pm-path.txt" | sed 's/^package://' | tr -d '\r')
    apkpath=$(printf '%s\n' "$apkpaths" | grep -E '/base\.apk$' | head -1)
    if [ -z "$apkpath" ]; then
      [ "$(printf '%s\n' "$apkpaths" | grep -c .)" = 1 ] && apkpath=$(printf '%s\n' "$apkpaths" | grep .)
    fi
    inst=""
    how="none"
    if [ -n "$apkpath" ]; then
      inst=$("$ADB" shell sha256sum "$apkpath" 2>/dev/null | awk '{print $1}' | tr -d '\r')
      how="sha256sum-on-device"
      if [ -z "$inst" ]; then
        # The image has no sha256sum: read the bytes out and hash them here instead. Which path ran
        # is recorded, because an untested fallback that silently produces nothing looks exactly
        # like a run that had nothing to prove.
        inst=$("$ADB" exec-out cat "$apkpath" 2>/dev/null | sha256sum | awk '{print $1}')
        how="exec-out-cat-on-host"
      fi
    fi
    say "installed apk: ${apkpath:-not found} sha256 ${inst:-unreadable} (via $how)"
    {
      printf 'package=%s\n' "$PKG"
      printf 'path=%s\n' "${apkpath:-not found}"
      printf 'installed_sha256=%s\n' "${inst:-unreadable}"
      printf 'hash_path=%s\n' "$how"
      printf 'wrapper_version=%s\n' "$v"
    } >"$OUT/installed-apk.txt"
    printf '%s\n' "$v" >"$OUT/wrapper-version.txt"
    if [ -n "$inst" ]; then
      case "$v" in
        *"apk=$inst"*) pass "version: the wrapper reports the APK that is actually installed" ;;
        *) fail "version: the wrapper reports a different APK than the installed one (installed $inst, wrapper says $v)" ;;
      esac
    fi
    # And stop here if it is the wrong build. Fourteen plausible-looking failures from a wrapper that
    # predates the code are worse than one line that says so: every later check would be measuring a
    # different program and reporting it as this one's behaviour.
    case "$v" in
      *work_list*) ;;
      *)
        say ""
        say "$CHECKS assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven, 0 screenshots"
        say "stopping: the wrapper on the device is not the build these checks were written for"
        exit 1
        ;;
    esac
    case "$v" in
      *camera*) ;;
      *)
        say ""
        say "$CHECKS assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven, 0 screenshots"
        say "stopping: the wrapper on the device has no camera service, so the camera checks would fail for a reason already known"
        exit 1
        ;;
    esac
  fi
fi

# The runtime permissions the checks exercise. The job grants these to the APK it installs, but this
# script drives its own example's package, and on run 47621934182 the grants went to
# dev.ruu.lifecycle - whose APK does not declare them - while dev.ruu.bridgedevice, which does
# declare them, never got them. Both notify checks then reported notify_denied and the Ruu-side
# record call was refused: the platform telling the truth about a permission nobody granted, read as
# a broken product. Granted here, once, for the package this script drives.
notify_granted=1
if ! "$ADB" shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1; then
  notify_granted=0
  fail "grant: POST_NOTIFICATIONS was refused for $PKG, so the notify capability cannot be asserted (the APK has to declare it)"
fi
# STATUS: the unpatched run 47780404450 does not exhibit this defect either - both grants succeeded
# there (POST_NOTIFICATIONS granted=1 RECORD_AUDIO granted=1) - so this is hardening of a branch that
# run never took. What would take it: a `pm grant` refused for a permission the APK does not declare,
# which needs a build without the declaration. It is NOT stageable on this emulator with the APK the
# job builds, so it stays hardening with its status written down rather than a fix.
"$ADB" shell pm grant "$PKG" android.permission.RECORD_AUDIO >/dev/null 2>&1 \
  || fail "grant: RECORD_AUDIO was refused for $PKG, so the record capability cannot be asserted (the APK has to declare it)"

if want_check save_document; then
  section "save_document: a file the app owns, saved where the user chooses"
  start_app || fail "save_document: the app did not start"
  # A source file inside the app's own storage, exactly what a program would save.
  put save-src.txt "ruu save_document test payload"
  clear_evt
  # 30 s, not the 10 s default: starting a system activity goes through the window manager on the
  # same device, and this emulator took 13-17 s to answer it. The wait has to exceed the app's own
  # bound for the call, or the check measures the harness.
  a=$(req save_document "files/save-src.txt|ruu-device-test.txt|text/plain" 30)
  case "$a" in
    *launched*) pass "save_document: launch ($a)" ;;
    timeout)
      # The assertion is that the dialog opens. When it is on screen and the reply is not, the
      # launch happened; saying "timeout" would report the reply and call it the launch.
      if "$ADB" shell dumpsys activity activities 2>/dev/null | grep -qi "documentsui"; then
        pass "save_document: launch (the SAF dialog is in front; no reply arrived within 30 s)"
      else
        fail "save_document: launch (wanted 'ok launched', got 'timeout' and no SAF dialog in front)"
      fi ;;
    *) fail "save_document: launch (wanted 'ok launched', got '$a')" ;;
  esac
  sleep 2
  # The picture is the dialog, so the assertion that the dialog is in front runs first and the shot
  # happens only when it holds. Plain shot(), not shot_when(): this picture is the input to the next
  # assertion - the Save node is looked up on the dialog in this image - so it is taken while the
  # dialog is open, and the compare against an earlier picture still applies.
  if dialog_in_front; then
    pass "save_document: the SAF dialog is in front, so the picture below is the dialog"
    STAGE_EVIDENCE_FOREIGN=1
    shot save-dialog
  else
    fail "save_document: the SAF dialog is not in front after the launch, so there is no dialog to photograph or tap"
  fi
  # The dialog is DocumentsUI: type a name and press Save. If the button cannot be found the check
  # says what the dump contained instead of guessing a coordinate.
  tap_text "ruu-device-test.txt" >/dev/null 2>&1
  if tap_text "SAVE" || tap_text "Save" || tap_text "Save as"; then
    save_pressed=1
    sleep 2
    if evt_has "saved "; then pass "save_document: the copy landed and the answer is an event"
    else fail "save_document: pressed Save but no 'saved' event (see $OUT/logcat.txt)"; fi
  else
    # Two different things look alike here, and only one of them is ours. The SAF dialog is the
    # system's, its layout is the API level's, and a selector we chose for one layout says nothing
    # about a phone that lays it out differently; that is a skip with the layout named. No dialog at
    # all is the emulator not presenting the surface, which is also a skip, with that said instead.
    if "$ADB" shell dumpsys activity activities 2>/dev/null | grep -qi "documentsui"; then
      skip "save_document: the SAF dialog is in front but carries no node labelled Save (screenshot $OUT/$(printf '%02d' "$SHOTS")-save-dialog.png): this API level lays the dialog out differently, and the save itself is untested here"
    else
      skip "save_document: no SAF dialog on screen after the launch request (screenshot $OUT/$(printf '%02d' "$SHOTS")-save-dialog.png): this emulator never presented the picker window, so there was nothing to tap"
    fi
    "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1 || true
  fi
  # The frame the save left behind exists only when a Save was pressed. When the dialog never
  # appeared, or carried no Save node, the stage has already said so with a skip that names what it
  # saw; a picture taken then is the dialog's screen or the app's, and it can only be an earlier
  # stage's picture with this stage's name on it.
  if [ "${save_pressed:-0}" = 1 ]; then
    shot save-done
  fi
fi
if want_check save_document; then focus_probe after-save-document; fi

if want_check files_permission; then
  section "perm_request(files): the only route that can actually grant it"
  start_app || fail "files_permission: the app did not start"
  clear_evt
  a=$(req permreq files)
  # The answer is the state, not "requested": all-files access is special access, so not holding it
  # is denied_permanently (the only route is Settings), and that is what a program has to see.
  files_route=1
  case "$a" in
    "ok denied_permanently") pass "files_permission: answers denied_permanently, the Settings route" ;;
    "ok granted") pass "files_permission: already granted" ;;
    "ok not_declared")
      # The honest answer, and the check's premise was wrong rather than the wrapper: this example does
      # not declare MANAGE_EXTERNAL_STORAGE, so it has no Settings route to open and not_declared is the
      # only true word for it. Run 47632425998 read that as a failure and then failed twice more for a
      # Settings screen and a perm event that could not exist. UNPROVEN, not a pass: the route is still
      # untested and the reason is the example, not the wrapper.
      unproven "files_permission: the answer is not_declared and that is the truth - this example does not declare MANAGE_EXTERNAL_STORAGE, so there is no Settings route for it to open. The four-word model is right; this check's premise was wrong"
      files_route=0
      ;;
    *) fail "files_permission: expected denied_permanently, got ($a)" ;;
  esac
  sleep 2
  if [ "$files_route" -eq 1 ]; then
  # The Settings screen is what the check below asserts on, so it has to be photographed while it is
  # in front - and only when this stage actually opened it. Run 47782284532 (v2, b8a046af) shot this
  # file with files_route=0, a run in which Settings was never opened: the picture came back
  # byte-identical to 01-save-dialog.png and failed twice for it. The picture is gated on the route
  # that establishes it, not taken in the hope that the route happened.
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
fi

if want_check biometric; then
  section "biometric: what this phone can do, and a prompt that answers by event"
  start_app || fail "biometric: the app did not start"
  a=$(req biometric state)
  case "$a" in
    "ok succeeded") pass "biometric: a prompt can be shown on this device" ;;
    "ok unavailable") skip "biometric: no usable biometric on this device (no reader, or nothing enrolled) - the answer is unavailable, not a failed authentication" ;;
    *) fail "biometric: state ($a)" ;;
  esac
  clear_evt
  a=$(req biometric "request|7|Unlock|device test")
  case "$a" in
    "ok asked") unproven "biometric: the prompt was shown and its answer arrives by event - adb cannot press a fingerprint sensor, so this proves the request and not the answer" ;;
    "ok unavailable") pass "biometric: no prompt shown, answered unavailable without blocking" ;;
    *) fail "biometric: request ($a)" ;;
  esac
  if evt_has "bio 7 "; then pass "biometric: an answer event was sent for request 7"
  else fail "biometric: no bio 7 event, so a program waiting on it would wait forever"; fi
fi

if want_check job_service; then
  section "job service: the installed package carries BIND_JOB_SERVICE"
  # The question that decides whether work_enqueue can ever succeed, asked of the package from
  # inside the app. A dumpsys on a starved emulator answered short twice; PackageManager does not.
  start_app_idle || fail "job_service: the app did not start"
  a=$(req jobsvc)
  req_slot "job_service"
  case "$a" in
    "ok "*"permission=android.permission.BIND_JOB_SERVICE"*) pass "job_service: the service carries BIND_JOB_SERVICE ($a)" ;;
    "ok "*"permission=none"*) fail "job_service: the service carries no permission, which is the IllegalArgumentException every work_enqueue gets ($a)" ;;
    "ok "*) fail "job_service: the service carries the wrong permission ($a)" ;;
    *) fail "job_service: no ServiceInfo for RuuJobService ($a)" ;;
  esac
fi

if want_check torch; then
  section "torch: the flash as a torch, and what it says when there is none"
  start_app || fail "torch: the app did not start"
  # 40 s, not the default 10: setTorchMode and getCameraCharacteristics are calls into the
  # camera service, and on this image they outlast the default bound even though the handler already
  # runs on its own thread (it has since ef12070). Run 47635794368: "torch: on (timeout)". The
  # assertion is unchanged; only the wait stops assuming a camera service answers as fast as the
  # wrapper does.
  a=$(req torch on 40)
  case "$a" in
    "ok on")
      pass "torch: on"
      want "torch: off" "ok off" "$(req torch off)"
      if "$ADB" shell dumpsys media.camera 2>/dev/null | grep -qi 'torch'; then
        pass "torch: the camera service reports a torch state"
      else
        skip "torch: this device's dumpsys media.camera does not report the torch, so on/off is all that was proven"
      fi ;;
    *no_flash*) skip "torch: this device has no flash to switch" ;;
    *perm_denied*) skip "torch: CAMERA is not granted, so the flash cannot be switched (the refusal is the right answer)" ;;
    *) fail "torch: on ($a)" ;;
  esac
fi

if want_check immersive; then
  section "immersive: the bars hidden, then back"
  start_app || fail "immersive: the app did not start"
  want "immersive: on" "ok on" "$(req immersive on)"
  sleep 1
  shot_when immersive
  # The bar change lands on the UI thread, and this rasteriser draws a frame every ~5 s (see the
  # frame time the job log prints), so a single read one second later measures the
  # rasteriser and not the wrapper. Poll for up to 20 s: the assertion is the same one, and only the
  # wait stops assuming a frame arrives quickly.
  a=""; i=0
  while [ "$i" -lt 10 ]; do
    a=$(req immersive state)
    [ "$a" = "ok on" ] && break
    i=$((i+1)); sleep 2
  done
  want "immersive: state reads back on" "ok on" "$a"
  want "immersive: off" "ok off" "$(req immersive off)"
  sleep 1
  shot_when immersive-off
fi

if want_check media; then
  section "media: the play/pause button reaches the system"
  start_app_idle || fail "media: the app did not start"
  # 40 s, not the default 10. The dispatch is a call into the media session service and it has no
  # bound of its own: on this image there is no player holding a session, and the call sits in binder
  # for longer than the default bound - runs 47625734735 and 47627138595 both read "timeout" with the
  # dispatch still in flight. The assertion is unchanged (the dispatch has to come back saying it
  # happened); only the wait stops assuming the media service answers as fast as the wrapper does.
  want "media: playpause is dispatched" "ok dispatched playpause" "$(req media playpause 40)"
  req_slot "media"
  a=$(req media nosuchkey)
  want "media: an unknown key is refused" "error bad_arg" "$a"
fi

if want_check perm_states; then
  section "permission states: the four words, and the one that must never be a denial"
  start_app_idle || fail "perm_states: the app did not start"
  # A permission the manifest declares. Whatever its state, it has to be one of the four words, and
  # it must never be not_declared: this app asks for the camera, so a not_declared here means the
  # declaration scan and the package disagree.
  a=$(req permstate camera)
  req_slot "perm_states"
  case "$a" in
    "ok granted"|"ok denied"|"ok denied_permanently") pass "permstate: camera is $a" ;;
    "ok not_declared") fail "permstate: camera is not_declared, but this build declares it - the declaration scan and the package disagree" ;;
    *) fail "permstate: camera ($a)" ;;
  esac
  # A permission nobody declares. This is the case the whole four-word model exists for: reported
  # as denied, it sends someone looking at the user for a permission the app never asked for.
  a=$(req permstate android.permission.READ_CONTACTS)
  want "permstate: an undeclared permission is not_declared, not a denial" "ok not_declared" "$a"
  # And asking for it must not show anything or resolve to a state the query would not report.
  a=$(req permreq android.permission.READ_CONTACTS)
  want "permreq: asking for an undeclared permission answers not_declared" "ok not_declared" "$a"
  # permstate must never prompt. The app's own record of what it has asked is the evidence: an
  # undeclared permission must not have been added to it by the query.
  a=$(get perm_asked.txt)
  case "$a" in
    *READ_CONTACTS*) fail "permstate: the query marked READ_CONTACTS as asked, so it prompted" ;;
    *) pass "permstate: the query did not mark anything as asked" ;;
  esac
  # The state file the wrapper keeps for the program carries the same answer, digit for digit.
  case "$(get perm_state.txt)" in
    camera=*) pass "perm_state.txt: still written for the program ($(get perm_state.txt))" ;;
    *) fail "perm_state.txt: missing" ;;
  esac
fi

if want_check back; then
  section "back: taken by the program, then given back to the system"
  start_app || fail "back: the app did not start"
  want "back: the count starts at 0" "0" "$(get back.txt)"
  a=$(req back_take on)
  want "back: taking back presses" "ok on" "$a"
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1
  sleep 1
  want "back: the first press is a count, not a close" "1" "$(get back.txt)"
  # The activity, not the pid: a taken press has to leave the app on screen, and "pidof still true"
  # is also what a cached, closed app looks like.
  if front_is_ours; then pass "back: the app is still on screen after a press it had taken"
  else fail "back: the app closed on a press it had taken"; fi
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1
  sleep 1
  want "back: the second press increments" "2" "$(get back.txt)"
  shot_when back-counted
  a=$(req back_take off)
  want "back: giving it back" "ok off" "$a"
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1
  sleep 2
  # The activity, not the pid. Run 47635794368: the activity closed, the launcher came up - the pass
  # condition - and the cached process was still there, so this asked pidof, called it a survival and
  # the focus guard turned it into a skip.
  if front_is_ours; then fail "back: the app is still in front after a press it had given back"
  else pass "back: the app left the screen once back was the system's again (a cached process may linger)"; fi
fi

if want_check finish; then
  section "finish: how the router closes the app"
  start_app || fail "finish: the app did not start"
  # The control: if the probe cannot see the app in front before the close, "it is gone afterwards"
  # proves nothing.
  if front_is_ours; then pass "finish: the app is in front before the close (the probe can see it)"
  else fail "finish: the app was not in front before the close, so the close proves nothing"; fi
  a=$(req finish)
  want "finish: the answer" "ok" "$a"
  sleep 2
  if front_is_ours; then fail "finish: the app is still in front after finish"
  else pass "finish: the app left the screen (a cached process may linger)"; fi
fi

if want_check work; then
  section "WorkManager: one wake, and the periodic minimum"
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
  # A schedule that answers ok and never runs is the failure this check exists for: wait for the
  # job to fire (5 s after the enqueue) and read the line the wrapper writes when it does.
  w=0
  while [ "$w" -lt 40 ]; do
    sleep 2
    w=$((w+2))
    ran=$(get work.txt)
    case "$ran" in *device-test*) break ;; esac
  done
  case "$ran" in
    *device-test*) pass "work: the job actually fired and wrote work.txt ($ran)" ;;
    *) fail "work: the job never fired in ${w}s, work.txt says '${ran:-nothing}'" ;;
  esac
  a=$(req work_cancel "device-test")
  want "work: cancel" "ok" "$a"
  no_shot work "the work calls answer over the channel and draw nothing, so the app's screen is not this stage's evidence"
      ;;
  esac
fi

if want_check camera; then
  section "camera: live frames pulled by the program, and a still"
  "$ADB" shell pm grant "$PKG" android.permission.CAMERA >/dev/null 2>&1 || true
  if ! start_app; then
    fail "camera: the app did not start"
  else
    a=$(req camera_open "320|240" 30)  # open + session config are bounded at 6 s each inside the app
    case "$a" in
      "ok "*) pass "camera: open ($a)" ;;
      *) fail "camera: open ($a)"; a="" ;;
    esac
    if [ -n "$a" ]; then
      sleep 3
      s1=$(req camera_seq)
      case "$s1" in
        "ok 0 "*) fail "camera: opened but no frame arrived in 3 s ($s1)" ;;
        "ok "*) unproven "camera: frames are arriving ($s1) - the emulator's camera is a test pattern, so this proves the path and not the hardware" ;;
        *) fail "camera: seq ($s1)" ;;
      esac
      g=$(req camera_grab "files/frame.rgba")
      case "$g" in
        "ok "*)
          # "<w> <h> <rot> <seq> <bytes> <name>": the expected byte count comes from the reply, not
          # from a constant, because the camera may open at a size other than the one asked for.
          gw=$(printf '%s' "$g" | awk '{print $2}')
          gh=$(printf '%s' "$g" | awk '{print $3}')
          want_bytes=$((gw*gh*4))
          sz=$("$ADB" shell run-as "$PKG" cat files/frame.rgba 2>/dev/null | wc -c | tr -d ' ')
          if [ "$sz" = "$want_bytes" ]; then pass "camera: the frame is ${gw}x${gh} RGBA ($sz bytes)"
          else fail "camera: the frame is $sz bytes, expected $want_bytes for ${gw}x${gh} RGBA"; fi
          ;;
        *) fail "camera: grab ($g)" ;;
      esac
      st=$(req camera_still "files/still.jpg")
      case "$st" in
        "ok "*)
          jsz=$("$ADB" shell run-as "$PKG" cat files/still.jpg 2>/dev/null | wc -c | tr -d ' ')
          if [ "$jsz" -gt 1000 ]; then pass "camera: still ($jsz bytes)"
          else fail "camera: the still is $jsz bytes, too small to be a JPEG"; fi
          ;;
        *) fail "camera: still ($st)" ;;
      esac
      a=$(req camera_close)
      want "camera: close" "ok" "$a"
    fi
    no_shot camera "the camera frames are pulled into files, not drawn, so this stage changes nothing on the display"
  fi
fi

if want_check sensor; then
  section "sensors: watch, sample, read, stop, for every kind a program can ask for"
  start_app_idle || fail "sensor: the app did not start"
  # All six kinds, not the three this check used to cover: accel, gyro, mag, compass, light and
  # proximity are what channel::sensor_watch documents, and a kind nobody exercised is a kind that
  # breaks in silence. mag is the magnetometer itself; compass is the platform's fused azimuth.
  for k in accel gyro mag compass light proximity; do
    a=$(req sensor_watch "$k|10")
    case "$a" in
      "ok "*) pass "sensor: watch $k -> ${a#ok }" ;;
      no_*) skip "sensor: this device has no $k (${a})" ; continue ;;
      timeout) fail_no_answer "sensor: watch $k (no answer inside the bound)"; continue ;;
      *) fail "sensor: watch $k ($a)"; continue ;;
    esac
    sleep 1
    v=$(req sensor "read $k")
    # Proximity is the read that timed out in 47655376338, so its slot is asserted by name.
    [ "$k" = proximity ] && req_slot "sensor"
    case "$v" in
      "ok "*)
        # Three integer fields, and the file the watch writes has to have lines in it: a read that
        # answers while the listener never fired would be the wrapper making up numbers.
        set -- $v
        case "$2$3$4" in
          ''|*[!0-9-]*) fail "sensor: read $k is not three integers ($v)" ;;
          *) pass "sensor: read $k answers three integers" ;;
        esac
        n=$(get "sensor_$k.txt" | grep -c . )
        if [ "${n:-0}" -ge 1 ]; then pass "sensor: $k wrote $n sample line(s) to files/sensor_$k.txt"
        else fail "sensor: $k answered a read but wrote no sample line"; fi
        unproven "sensor: $k values ($v) - an emulator's sensors are synthetic, so this proves the path and not the readings"
        ;;
      *) fail "sensor: read $k ($v)" ;;
    esac
    a=$(req sensor_stop "$k")
    want "sensor: stop $k" "ok" "$a"
  done
  # A kind the phone does not have is an error that names it, not a silent zero.
  a=$(req sensor_watch "nosuchsensor|10")
  case "$a" in
    *unknown_kind*accel*) pass "sensor: an unknown kind is refused and the refusal lists the kinds ($a)" ;;
    timeout) fail_no_answer "sensor: an unknown kind got no answer inside the bound" ;;
    error*) fail "sensor: an unknown kind is refused but the refusal does not list the kinds ($a)" ;;
    *) fail "sensor: an unknown kind was not refused ($a)" ;;
  esac
  no_shot sensor "the sensor readings are written to files, not drawn, so this stage changes nothing on the display"
fi

if want_check battery; then
  section "battery: the level, charging and plug, checked against the system's own number"
  start_app || fail "battery: the app did not start"
  a=$(req battery)
  case "$a" in
    "ok "*) pass "battery: answered ($a)" ;;
    *) fail "battery: ($a)"; a="" ;;
  esac
  if [ -n "$a" ]; then
    lvl=$(printf '%s' "$a" | sed -n 's/.*level=\(-*[0-9]*\).*/\1/p')
    chg=$(printf '%s' "$a" | sed -n 's/.*charging=\([01]\).*/\1/p')
    plg=$(printf '%s' "$a" | sed -n 's/.*plugged=\([a-z]*\).*/\1/p')
    case "$lvl" in
      ''|*[!0-9-]*) fail "battery: no level in the reply ($a)" ;;
      *) if [ "$lvl" -ge 0 ] && [ "$lvl" -le 100 ]; then pass "battery: level $lvl is a percentage"
         else fail "battery: level $lvl is not 0..100"; fi ;;
    esac
    case "$chg" in 0|1) pass "battery: charging=$chg" ;; *) fail "battery: no charging field ($a)" ;; esac
    case "$plg" in ac|usb|wireless|none) pass "battery: plugged=$plg" ;; *) fail "battery: plugged=$plg is not a plug kind" ;; esac
    # The system's own number, read from outside the app. Within one point, because the level can
    # move between the two reads; a wider gap is the bridge reporting something else entirely.
    sys=$("$ADB" shell dumpsys battery 2>/dev/null | tee "$OUT/dumpsys-battery.txt" | tr -d '\r' | sed -n 's/^ *level: *\([0-9]*\).*/\1/p' | head -1)
    case "$sys" in
      ''|*[!0-9]*) skip "battery: this device's dumpsys battery reported no level to compare against" ;;
      *) d=$((lvl - sys)); [ "$d" -lt 0 ] && d=$((-d))
         if [ "$d" -le 1 ]; then pass "battery: the bridge's $lvl matches the system's $sys"
         else fail "battery: the bridge says $lvl and the system says $sys"; fi ;;
    esac
  fi
fi

if want_check net; then
  section "net: connected, what kind, metered, checked against the system's default network"
  start_app || fail "net: the app did not start"
  a=$(req net)
  case "$a" in
    "ok "*) pass "net: answered ($a)" ;;
    *) fail "net: ($a)"; a="" ;;
  esac
  if [ -n "$a" ]; then
    conn=$(printf '%s' "$a" | sed -n 's/.*connected=\([01]\).*/\1/p')
    kind=$(printf '%s' "$a" | sed -n 's/.*kind=\([a-z0-9_-]*\).*/\1/p')
    met=$(printf '%s' "$a" | sed -n 's/.*metered=\([01]\).*/\1/p')
    case "$conn" in 0|1) pass "net: connected=$conn" ;; *) fail "net: no connected field ($a)" ;; esac
    case "$met" in 0|1) pass "net: metered=$met" ;; *) fail "net: no metered field ($a)" ;; esac
    case "$kind" in
      '') fail "net: no kind field ($a)" ;;
      none) if [ "$conn" = 0 ]; then pass "net: no network, and the kind agrees"
            else fail "net: connected=1 while the kind says none"; fi ;;
      *) if [ "$conn" = 1 ]; then pass "net: kind=$kind while connected"
         else fail "net: kind=$kind while connected=0"; fi ;;
    esac
    # Independent: the system's default network. Only asserted when dumpsys answers in a shape this
    # script recognises, because a parse that guesses is how a check starts failing for the wrong
    # reason on a device nobody is holding.
    # Every line that names the field, not the first one: a dump that carries more than one section
    # with the line (a stale one ahead of the live one is the shape that fooled the focus read in run
    # 47792304857) is ambiguous, and an ambiguous system read is a skip with its reason, never a guess.
    sys_all=$("$ADB" shell dumpsys connectivity 2>/dev/null | tee "$OUT/dumpsys-connectivity.txt" | tr -d '\r' | grep 'Active default network' || true)
    sys=$(printf '%s\n' "$sys_all" | sed -E 's/^[^:]*: *//' | grep . | sort -u)
    case "$sys" in
      '') skip "net: this device's dumpsys connectivity did not report a default network to compare against" ;;
      *'
'*) skip "net: dumpsys connectivity reported more than one distinct 'Active default network' value ($(printf '%s' "$sys" | tr '\n' ' ')), so the system side of this comparison is ambiguous" ;;
      *none*) if [ "$conn" = 0 ]; then pass "net: the system reports no default network either"
               else fail "net: the bridge says connected=1, the system says no default network"; fi ;;
      *) if [ "$conn" = 1 ]; then pass "net: the system reports a default network too"
         else fail "net: the bridge says connected=0, the system reports a default network"; fi ;;
    esac
  fi
fi

if want_check notify; then
  section "notifications: post and cancel"
  start_app || fail "notify: the app did not start"
  a=$(req notify "device test|posted by the bridge test")
  case "$a" in
    "ok "*) pass "notify: posted, id ${a#ok }"; NID="${a#ok }" ;;
    *notify_denied*)
      if [ "$notify_granted" = "0" ]; then
        skip "notify: POST_NOTIFICATIONS is not granted to $PKG on this image (the APK does not declare it), so the post is refused by the platform"
        NID=""
      else
        fail "notify: post failed ($a) although POST_NOTIFICATIONS was granted"; NID=""
      fi ;;
    *) fail "notify: post failed ($a)"; NID="" ;;
  esac
  sleep 1
  no_shot notify "a posted notification lives in the shade, not in this app's window, so this stage changes nothing on the display"
  if [ -n "$NID" ]; then
    a=$(req notify "cancel|$NID")
    want "notify: cancel" "ok" "$a"
  fi
fi

if want_check screen; then
  section "screen_keep_on: on and off"
  start_app || fail "screen: the app did not start"
  a=$(req screen_keep_on on)
  want "screen: on" "ok" "$a"
  no_shot screen-on "keep-screen-on changes the display timeout, not a pixel, so this stage changes nothing on the display"
  a=$(req screen_keep_on off)
  want "screen: off" "ok" "$a"
  # The flag is on the window, so it has to be readable back: dumpsys reports it while it is set.
  a=$(req screen_keep_on on)
  sleep 1
  if "$ADB" shell dumpsys window 2>/dev/null | tee "$OUT/dumpsys-window-screen.txt" | grep -q "KEEP_SCREEN_ON"; then
    pass "screen: the window really carries KEEP_SCREEN_ON"
  else
    skip "screen: this device's dumpsys window does not report the flag, so on/off is all that was proven"
  fi
  a=$(req screen_keep_on off)
  want "screen: off again" "ok" "$a"
fi

if want_check ruu_side; then
  section "the Ruu side: a real program calling the same services"
  # Not a SKIP any more: the example exists and the channel functions it calls are in the language.
  # The program asserts each answer itself and prints one line per call; print() on Android goes to
  # logcat under the tag "ruu", so this reads the program's own verdicts, not the wrapper's.
  if ! command -v node >/dev/null 2>&1; then
    skip "ruu_side: no node here to build the example"
  elif ! node bin/ruu.js build android examples/bridge-device/main.ruu --out="$OUT/ruu-side" >"$OUT/ruu-side-build.txt" 2>&1; then
    fail "ruu_side: the example did not build (see $OUT/ruu-side-build.txt)"
  else
    apk=$(ls "$OUT"/ruu-side/*.apk 2>/dev/null | head -1)
    if [ -z "$apk" ]; then
      fail "ruu_side: the example built no APK (see $OUT/ruu-side-build.txt)"
    else
      # The job installs this lane's APK itself, so when it did, use that install rather than
      # replacing the very build the run was dispatched for.
      if [ -n "$APK" ] && "$ADB" shell pm path "$PKG" >/dev/null 2>&1; then
        say "ruu_side: using the APK the job installed for $PKG"
        installed=0
      else
        "$ADB" uninstall "$PKG" >/dev/null 2>&1
        "$ADB" install -r "$apk" >"$OUT/ruu-side-install.txt" 2>&1 && installed=0 || installed=1
      fi
      if [ "$installed" != "0" ]; then
        fail "ruu_side: could not install the example APK (see $OUT/ruu-side-install.txt)"
      else
        # The permissions this program exercises, granted to the package the program runs in. On run
        # 47621934182 the grants went to the APK the job installed while this lane drove its own, so
        # notify answered notify_denied and record_start answered perm_denied: the platform telling
        # the truth about a permission nobody granted, read as a broken product.
        "$ADB" shell pm grant "$PKG" android.permission.CAMERA >/dev/null 2>&1 || true
        # Whether each grant took is a state this stage asserts against, not something to hide: with
        # POST_NOTIFICATIONS in place notify must answer ok, and without it the denial is the
        # platform's correct answer. Recording the result is what lets the two cases be told apart
        # instead of a correct denial being reported as a broken product.
        notify_granted=1
        "$ADB" shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || notify_granted=0
        audio_granted=1
        "$ADB" shell pm grant "$PKG" android.permission.RECORD_AUDIO >/dev/null 2>&1 || audio_granted=0
        say "ruu_side: POST_NOTIFICATIONS granted=$notify_granted RECORD_AUDIO granted=$audio_granted"
        # A stopped app, so the stage in the intent is read. `am start` on an activity that is
        # already up delivers onNewIntent and never runs onCreate again, so autoMode() keeps the
        # stage it had: run 47624884531 launched the program into an app that was already open in
        # library mode and the program never ran at all - sixty seconds of no line, then twenty
        # "no line at all" failures for calls that were never made.
        "$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
        "$ADB" logcat -c >/dev/null 2>&1
        # Stream the one tag into a file from before the app starts, rather than dumping the shared
        # buffer every two seconds. A dump loses whatever the ring buffer has already wrapped, and
        # the system spams this buffer hard enough that the first five steps of this program were
        # gone by the time the program ended: the read then reported "no line at all" for calls that
        # had answered. A stream to a file cannot lose a line it already took.
        "$ADB" logcat -s ruu:* >"$OUT/ruu-side-logcat.txt" 2>/dev/null &
        logcat_pid=$!
        # ...but only once the stream is attached. On run 47621934182 the stream was still opening
        # when the program started: the file's first line was step 08, steps 01-06 (every work_*
        # call) had already printed, and five assertions that had answered were reported as "no
        # line at all". A marker written to the same tag and waited for here proves the pipe is
        # live before the program can write anything into it.
        stream_live=0
        for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
          "$ADB" shell log -t ruu harness-logcat-ready >/dev/null 2>&1 || true
          sleep 0.3
          if grep -aq "harness-logcat-ready" "$OUT/ruu-side-logcat.txt" 2>/dev/null; then stream_live=1; break; fi
        done
        if [ "$stream_live" != 1 ]; then
          # The stream never showed its own marker, so the capture may be missing the program's
          # first lines - and every assertion below reads that file. A warning here is a verdict in
          # disguise: the lines the checks need may not be in the evidence at all. It is UNPROVEN,
          # which is counted apart from PASS and cannot be read as one.
          unproven "ruu_side: the logcat stream never showed the harness marker, so the program's first lines may be missing from this run's evidence and the lines the checks below read may not be the whole stream"
        fi
        # The emulator can be given a location fix, so "unavailable" is only the platform's answer
        # when there was none to have. adb emu geo fix takes <longitude> <latitude>; a real device
        # refuses it, and then the fix really is absent and the gps answer stays unproven.
        gps_fix_sent=0
        if "$ADB" emu geo fix 31.04 30.04 >/dev/null 2>&1; then gps_fix_sent=1; fi
        say "ruu_side: gps fix sent=$gps_fix_sent"
        # What the platform says about location, recorded instead of inferred, and what the bridge's
        # own Java gps call answers after the same fix. The bridge is not the runtime: when both answer
        # unavailable, the platform gave neither of them a fix, and the runtime's gps path is unproven
        # here rather than wrong. When the bridge answers and the runtime does not, that is the product.
        # Grant location like the other runtime permissions this stage exercises, and record whether
        # it took: run 47694059026 showed location_mode=3 with ACCESS_FINE_LOCATION granted=0, so the
        # app was asking a platform that had location on while the app had no permission to read it,
        # and "unavailable" was the only answer available to it.
        "$ADB" shell pm grant "$PKG" android.permission.ACCESS_FINE_LOCATION >/dev/null 2>&1 || true
        "$ADB" shell pm grant "$PKG" android.permission.ACCESS_COARSE_LOCATION >/dev/null 2>&1 || true
        loc_mode=$("$ADB" shell settings get secure location_mode 2>/dev/null | tr -d '\r')
        fine_granted=$("$ADB" shell dumpsys package "$PKG" 2>/dev/null | tr -d '\r' | grep -c 'ACCESS_FINE_LOCATION: granted=true')
        bridge_gps=$(req gps)
        say "ruu_side: location_mode=${loc_mode:-unknown} ACCESS_FINE_LOCATION granted=${fine_granted:-unknown} bridge gps='${bridge_gps:-none}'"
        "$ADB" shell am start -n "$PKG/dev.ruu.app0.MainActivity" --es ruu_mode program >/dev/null 2>&1
        # Wait for the program's own last line rather than guessing how long the program takes: a
        # fixed sleep is a race with the device, and a lost race looks exactly like a broken wrapper.
        waited=0
        got=""
        died=""
        while [ "$waited" -lt 60 ]; do
          sleep 2
          waited=$((waited+2))
          got=$(grep -a "ruu-side ok" "$OUT/ruu-side-logcat.txt" | head -1)
          [ -n "$got" ] && break
          died=$(program_died "$OUT/ruu-side-logcat.txt") && break
        done
        kill "$logcat_pid" >/dev/null 2>&1 || true
        wait "$logcat_pid" 2>/dev/null || true
        if [ -z "$got" ]; then
          tail3=$(grep -a " ruu " "$OUT/ruu-side-logcat.txt" 2>/dev/null | tail -3 | tr '\n' ' ')
          if ! app_running && grep -aq 'bridge-device: step ' "$OUT/ruu-side-logcat.txt" 2>/dev/null; then
            fail "ruu_side: the app process DIED while the program ran, after ${waited}s (crash: ${died:-no crash line in logcat}; last program lines: ${tail3:-none})"
          else
            fail "ruu_side: the program never reached its last line in ${waited}s (logcat in $OUT/ruu-side-logcat.txt; last lines: ${tail3:-none})"
          fi
        else
          pass "ruu_side: the program ran to the end through the wrapper"
          # The window has to cover the program's first step, not only its last. The marker proves
          # the stream was attached; this proves the file holds the start of the program, so nobody
          # reads steps 08 onward and reports "no line at all" for a call that answered at step 01.
          first_step=$(grep -a -m1 'bridge-device: step ' "$OUT/ruu-side-logcat.txt" 2>/dev/null | sed 's/.*bridge-device: step //')
          case "$first_step" in
            01*) pass "ruu_side: the logcat window starts at step 01 ($first_step)" ;;
            "") fail "ruu_side: the logcat window holds no step line at all, so nothing in it is evidence" ;;
            *) fail "ruu_side: the logcat window starts at step '$first_step', not step 01, so a 'no line at all' below may be the window and not the program" ;;
          esac
        fi
        # Every call the program made reports its own verdict; a FAIL line names the one that broke.
        for name in "work_periodic 15" "work_periodic 5 refused" "work_enqueue" "work_list" "work_cancel" "back_take on" "back_take off" "sensor_watch" "sensor_read" "sensor_stop" "screen_keep_on on" "screen_keep_on off" "notify" "clipboard" "vibrate" "gps" "record" "camera_open" "camera_seq" "camera_grab" "camera_still" "camera_close"; do
          # The " | " is the name boundary: matching "ok work_cancel" alone also matches
          # "ok work_cancel periodic", which reported a real timeout as a pass.
          line=$(grep -a -F "ok $name |" "$OUT/ruu-side-logcat.txt" | head -1)
          if [ -n "$line" ]; then pass "ruu_side: $name"; else
            bad=$(grep -a -F "FAIL $name |" "$OUT/ruu-side-logcat.txt" | head -1)
            if [ -n "$bad" ]; then
              if [ "$name" = "notify" ] && [ "${notify_granted:-1}" = "0" ]; then
                skip "ruu_side: notify (POST_NOTIFICATIONS is not granted to $PKG here, so notify_denied is the platform's answer, not a broken post)"
              elif [ "$name" = "record" ] && [ "${audio_granted:-1}" = "0" ] && case "$bad" in *perm_denied*) true ;; *) false ;; esac; then
                skip "ruu_side: record (RECORD_AUDIO is not granted to $PKG here, so perm_denied is the platform's answer, not a broken recorder)"
              elif [ "$name" = "gps" ] && [ "${gps_fix_sent:-0}" = "0" ]; then
                fail "ruu_side: gps ($bad) because adb emu geo fix was refused, so no fix could be set; this is a red, not an unavailable"
              elif [ "$name" = "gps" ] && [ "${gps_fix_sent:-0}" = "1" ]; then
                # The bridge's own request (made before the program starts) is recorded, not read as a
                # cause: a 10 s timeout means no answer arrived, and run 47779697399 does not say why
                # (the channel file still held the previous reply). The location stage is the clean
                # probe of the platform; this line is only the runtime's own call.
                fail "ruu_side: gps ($bad) after adb emu geo fix was sent. The bridge's own request before the program started got '${bridge_gps:-none}' (location_mode=${loc_mode:-unknown}, ACCESS_FINE_LOCATION granted=${fine_granted:-unknown}); a timeout there is no answer, not evidence about the platform. The location stage says whether a fix reaches the providers"
              elif [ "$name" = "gps" ] && case "$bad" in *unavailable*) true ;; *) false ;; esac; then
                # "FAIL gps | unavailable" is the program reporting the platform's answer: this image
                # has no location fix, and the wrapper said so correctly. The call is proven - the
                # program got an answer through the channel - and the fix is what cannot be proven
                # here. Unproven, not a pass and not the app's fault.
                unproven "ruu_side: gps answered 'unavailable' - this image has no location fix, so the call is proven and the fix is not"
              else
                fail "ruu_side: $name ($bad)"
              fi
            else
              # record is two calls: record_start prints its own verdict, and the record line only
              # exists when the start succeeded. "record (no line at all)" was the pair's first half
              # failing, so report that verdict instead of a missing line.
              # A missing line has to be impossible to report when a line exists. Whatever the file
              # holds for this name is printed with the failure, so the next reader sees what was
              # actually there instead of concluding the program never made the call: run
              # 47621934182 reported "record (no line at all)" while the file held
              # "FAIL record_start | perm_denied" on line 141.
              # STATUS: the unpatched run 47780404450 does not exhibit this defect - it has no "no
              # line at all" line anywhere - so this is hardening of a branch that run never took,
              # not a fix proven by it. What would take the branch: a program call that fails before
              # writing its own line. It is stageable on the emulator: revoke RECORD_AUDIO for the
              # package, run ONLY="ruu_side", and record_start answers perm_denied, so the record
              # line does not exist and this path runs.
              near=$(grep -a -F "$name" "$OUT/ruu-side-logcat.txt" 2>/dev/null | tail -3 | tr '\n' ' ')
              paired=""
              if [ "$name" = "record" ]; then paired=$(grep -a -F "FAIL record_start |" "$OUT/ruu-side-logcat.txt" | head -1); fi
              if [ -n "$paired" ]; then fail "ruu_side: record (record_start refused: $paired)"
              else fail "ruu_side: $name (no line at all; the file's lines for this name: ${near:-none})"; fi
            fi
          fi
        done
        # A screenshot here, not no_shot: run 47694059026 showed the screen DOES change during this
        # stage - the program-mode launch puts something different on the display - so this is the one
        # stage of the six whose picture is worth taking, and shot_when's uniqueness check is the
        # right assertion for it.
        shot_when ruu-side
        "$ADB" shell run-as "$PKG" ls files >"$OUT/ruu-side-files.txt" 2>/dev/null || true
      fi
    fi
  fi
fi

if want_check clipboard; then
  section "clipboard: set, then read back"
  start_app || fail "clipboard: the app did not start"
  a=$(req clipset "ruu-clipboard-roundtrip")
  want "clipboard: set" "ok" "$a"
  a=$(req clipget "")
  want "clipboard: read back what was just set" "ruu-clipboard-roundtrip" "$a"
fi

if want_check openurl; then
  section "open URL and open app"
  start_app || fail "openurl: the app did not start"
  a=$(req open "url|https://example.com")
  case "$a" in
    "ok "*) pass "openurl: a browser took the url" ;;
    *no_handler*) skip "openurl: no app on this device handles a web url" ;;
    *) fail "openurl: open url ($a)" ;;
  esac
  a=$(req open "app|com.android.settings")
  case "$a" in
    "ok "*) pass "openurl: Settings was started by package" ;;
    *no_handler*) skip "openurl: com.android.settings is not installed here" ;;
    *) fail "openurl: open app ($a)" ;;
  esac
  # The browser this check opens answers a first-run image with its welcome wizard, which takes the
  # front and then wedges the window stack ("Activity top resumed state loss timeout", run
  # 47621934182) for whatever runs next. Closed here, after the assertion, so the pick check is not
  # measuring the browser's onboarding.
  "$ADB" shell am force-stop com.android.chrome >/dev/null 2>&1 || true
  start_app >/dev/null 2>&1 || true
fi

if want_check share; then
  section "share sheet"
  start_app || fail "share: the app did not start"
  a=$(req share "ruu share sheet test")
  want "share: the chooser opened" "ok" "$a"
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1
fi

if want_check vibrate; then
  section "vibrate"
  start_app || fail "vibrate: the app did not start"
  a=$(req vibrate "200")
  case "$a" in
    "ok "*) unproven "vibrate: the call answered ($a) - whether it is felt is not something a dump can tell" ;;
    *no_vibrator*) skip "vibrate: this device reports no vibrator" ;;
    *) fail "vibrate: ($a)" ;;
  esac
  a=$(req vibrate "100,200,100")
  want "vibrate: a pattern" "ok" "$a"
fi

if want_check location; then
  section "location: last known fix"
  start_app || fail "location: the app did not start"
  "$ADB" shell pm grant "$PKG" android.permission.ACCESS_FINE_LOCATION >/dev/null 2>&1 || true
  # The fix is set, then asked for. A refused "geo fix" is a red that names it, and so is a fix that
  # was set and never arrived: neither is "unavailable".
  if ! "$ADB" emu geo fix 31.04 30.04 >/dev/null 2>&1; then
    fail "location: adb emu geo fix was refused, so no fix could be set on this device"
  else
    a=""
    for _ in 1 2 3 4 5; do
      a=$(req gps)
      case "$a" in "ok "*) break ;; esac
      sleep 2
    done
    case "$a" in
      "ok "*) pass "location: a fix set with adb emu geo fix arrived ($a)" ;;
      *unavailable*)
        # getLastKnownLocation legitimately returns nothing until something has asked for updates, so
        # one miss does not say product or probe. Ask the other way: register a listener (loc watch),
        # send the fix again, and read what the listener got. The two answers split the cases.
        w=$(req loc "watch 1000 0")
        "$ADB" emu geo fix 31.04 30.04 >/dev/null 2>&1 || true
        r=""
        for _ in 1 2 3 4 5 6; do
          sleep 2
          r=$(req loc read)
          case "$r" in "ok "*) break ;; esac
        done
        req loc stop >/dev/null
        case "$r" in
          "ok "*) fail "location: getLastKnownLocation had no fix after adb emu geo fix, but a listener (loc watch: $w) received one ($r): the emulator's fix reaches the providers, so the last-known read is the wrong question for a fresh fix (probe), and the runtime's gps call needs a listener first" ;;
          *) fail "location: no fix by getLastKnownLocation and none by a listener either (watch: $w, read: $r) after adb emu geo fix: the emulator's fix did not reach this app's providers (location_mode=$("$ADB" shell settings get secure location_mode 2>/dev/null | tr -d '\r'))" ;;
        esac ;;
      *) fail "location: ($a)" ;;
    esac
  fi
fi

if want_check mic; then
  section "mic: record, then stop"
  "$ADB" shell pm grant "$PKG" android.permission.RECORD_AUDIO >/dev/null 2>&1 || true
  start_app || fail "mic: the app did not start"
  a=$(req rec "start|files/rec.m4a|5000")
  case "$a" in
    "ok "*) pass "mic: recording started ($a)" ;;
    *perm_denied*) fail "mic: RECORD_AUDIO was refused even after pm grant" ;;
    *) fail "mic: start ($a)"; a="" ;;
  esac
  if [ -n "$a" ]; then
    sleep 2
    a=$(req rec "stop")
    want "mic: stop" "ok" "$a"
    bytes=$(printf '%s' "$a" | awk '{print $NF}')
    if [ "${bytes:-0}" -gt 1000 ] 2>/dev/null; then pass "mic: the recording is $bytes bytes"
    else fail "mic: the recording is ${bytes:-0} bytes, too small to be audio"; fi
  fi
fi

if want_check permission_denial; then
  section "permission_denial: without the grant the app reports a permission error"
  # Its own declared stage. Everything else runs with the grants; this one revokes them, asks, and
  # restores them. The answer has to be the named error: not a crash, not silence.
  "$ADB" shell pm revoke "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true
  "$ADB" shell pm revoke "$PKG" android.permission.RECORD_AUDIO >/dev/null 2>&1 || true
  start_app || fail "permission_denial: the app did not start"
  a=$(req notify "device test|posted without the grant")
  case "$a" in
    *notify_denied*) pass "permission_denial: notify without POST_NOTIFICATIONS answered notify_denied" ;;
    "ok "*) fail "permission_denial: notify posted although POST_NOTIFICATIONS was revoked ($a)" ;;
    *) fail "permission_denial: notify without the grant answered '$a', expected notify_denied" ;;
  esac
  a=$(req rec "start|files/denied.m4a|3000")
  case "$a" in
    *perm_denied*) pass "permission_denial: record without RECORD_AUDIO answered perm_denied" ;;
    "ok "*) fail "permission_denial: record started although RECORD_AUDIO was revoked ($a)"; req rec "stop" >/dev/null ;;
    *) fail "permission_denial: record without the grant answered '$a', expected perm_denied" ;;
  esac
  # The same program_died() the camera-loop script uses. It wants a file carrying the "step started"
  # marker; this stage's own requests are the steps, so the marker is written for them.
  printf 'bridge-device: step permission_denial\n' >"$OUT/denial-steps.txt"
  if died=$(program_died "$OUT/denial-steps.txt"); then
    fail "permission_denial: the app process died while a permission was missing: $died"
  else
    pass "permission_denial: the app process is still alive after both denied calls"
  fi
  "$ADB" shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true
  "$ADB" shell pm grant "$PKG" android.permission.RECORD_AUDIO >/dev/null 2>&1 || true
fi

if want_check pick; then
  section "file picker: it opens, and backing out is reported as canceled"
  start_app || fail "pick: the app did not start"
  was_front=0
  front_is_ours && was_front=1
  clear_evt
  a=$(req pick "*/*" 30)
  if [ "$was_front" = 0 ] && [ "$a" = "timeout" ]; then
    # Run 47621934182 reached this check with no resumed activity at all, right after the browser's
    # first-run wizard. A request written to an app that is not on screen is not a picker that
    # failed to launch, so this says which it was and does not count it as either.
    skip "pick: nothing was resumed before the request (the browser's first-run wizard had just wedged the stack), so the picker was never driven"
  else
    want "pick: the picker was launched" "ok" "$a"
  fi
  sleep 2
  # The activity by name (topResumedActivity), not the first line that mentions a resumed one.
  fg=$(top_activity)
  case "$fg" in
    *documentsui*|*DocumentsUI*) pass "pick: DocumentsUI is in front"
      # The picture is the picker, so it is taken only where the assertion above says the picker is
      # in front. Before this the shot sat after the case, so a run that skipped - nothing resumed,
      # or the picker is not the AOSP one - still photographed the screen under this stage's name.
      # A skip is not a verdict, so it must not satisfy shot_when's gate, and it must not produce a
      # picture either.
      STAGE_EVIDENCE_FOREIGN=1
      shot_when pick ;;
    *) skip "pick: the picker's activity is not the AOSP one on this device, so this run cannot say the picker was driven ($fg)" ;;
  esac
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1
  sleep 2
  ev=$(get chan_evt.txt)
  case "$ev" in
    *"pick canceled"*) pass "pick: backing out answers pick canceled" ;;
    *"pick failed"*) fail "pick: backing out answered a failure ($ev)" ;;
    *) fail "pick: no answer after backing out ($ev)" ;;
  esac
fi

# The link stage reads the app's own file, so the file has to be this stage's. link.txt was never
# cleared, and the stage slept three seconds and read whatever was there: a link.txt left by an
# earlier stage - or by an earlier run of this one - would have passed the assertion without the deep
# link landing at all. Cleared here, then waited for, up to 10 s, so the pass rests on the app writing
# it during this stage. The assertion is unchanged; what it reads is not.
link_stage() {
  section "deep links: the uri lands in files/link.txt"
  put link.txt ""
  "$ADB" shell am force-stop "$PKG" >/dev/null 2>&1
  "$ADB" shell am start -a android.intent.action.VIEW -d "https://example.com/ruu-deep-link" -n "$PKG/dev.ruu.app0.MainActivity" >/dev/null 2>&1
  local i=0 l=""
  while [ "$i" -lt 20 ]; do
    l=$(get link.txt)
    [ -n "$l" ] && break
    sleep 0.5; i=$((i+1))
  done
  l=$(get link.txt)
  [ -z "$l" ] && say "   note: link.txt was still empty 10 s after the deep link, so nothing was written by this stage"
  want "link: the uri is in link.txt" "https://example.com/ruu-deep-link" "$l"
  # A deep link writes files/link.txt and draws nothing of its own: the screen is the app's ordinary
  # screen, which after-launch.png already shows. Run 47800371376 photographed it anyway and the
  # identity gate refused it as byte-identical to after-launch.png - correctly. Declared here, the
  # way work, camera, sensor, notify, screen-on and ptouch already are.
  no_shot link "a deep link writes files/link.txt and draws nothing of its own, so the screen is the app's ordinary screen and an earlier picture already shows it"
}

if want_check link; then
  link_stage
fi

if want_check ptouch; then
  section "ptouch: two real fingers, written to the touchscreen node"
  # adb's input sends one pointer and cannot do two, so a genuine second finger has to go to the
  # touchscreen's evdev node with sendevent. That needs root: an emulator image gives it, a real
  # phone never does, and on a phone this check SKIPs with that reason instead of pretending.
  if ! "$ADB" root >/dev/null 2>&1; then
    skip "ptouch: adb root is refused here, and sendevent needs it to write the touchscreen node"
  else
    sleep 1
    if [ "$("$ADB" shell id 2>/dev/null | grep -c 'uid=0')" != "1" ]; then
      skip "ptouch: adb root did not take effect, so the touchscreen node cannot be written"
    else
      "$ADB" shell getevent -pl >"$OUT/touchscreen.txt" 2>/dev/null || true
      geo=$(python3 tools/device/touchscreen.py find <"$OUT/touchscreen.txt" 2>/dev/null)
      if [ -z "$geo" ]; then
        unproven "ptouch: this image's touchscreen advertises no ABS_MT_POSITION_X/Y, so no multi-touch can be injected here"
      else
        read -r node maxx maxy <<<"$geo"
        # Physical size by name. `wm size` also prints "Override size:" when one is set, and the
        # coordinates below are physical pixels.
        size=$("$ADB" shell wm size 2>/dev/null | tee "$OUT/wm-size.txt" | tr -d '\r' | sed -n -E 's/^Physical size: *//p' | head -1)
        sw=${size%x*}
        sh=${size#*x}
        # The surface has to be in the window before a gesture can land on it. start_app starts the
        # app idle, which is what the service checks need so no program competes for chan_req.txt,
        # and an idle app never puts its SurfaceView on screen: the view is created and given the
        # touch listener, but only a program run or a surface run adds it to the layout. So every
        # gesture landed on the report screen and chan_evt.txt stayed empty, and an empty stream
        # read as "two pointers never arrived" on every build. "surface" mode is the app with its
        # surface on screen and no program running.
        put screen.txt ""
        start_app --es ruu_mode surface || fail "ptouch: the app did not start"
        # Laid out, not merely requested: files/screen.txt carries "<x> <y> <w> <h> ..." and is
        # written when the surface reports a size, so a zero width means the gesture has nowhere to
        # land and the two pointer checks below would be measuring the report screen again.
        laid=0
        i=0
        while [ "$i" -lt 20 ]; do
          laid=$(get screen.txt | cut -d' ' -f3)
          case "$laid" in ''|0) ;; *) break ;; esac
          sleep 0.25; i=$((i+1))
        done
        case "$laid" in
          ''|0) fail "ptouch: the surface never came up (files/screen.txt width '${laid}'), so a gesture has nowhere to land" ;;
          *) pass "ptouch: the surface is on screen, ${laid} wide" ;;
        esac
        # adb root restarted adbd a moment ago and this is the only check that runs after it: prove
        # the harness can still read the app's own files, or an empty one here says nothing about
        # the app at all.
        if ! "$ADB" shell run-as "$PKG" cat files/screen.txt >/dev/null 2>&1; then
          fail "ptouch: run-as cannot read the app's files after adb root, so an empty event file here would say nothing about the app"
        fi
        say "ptouch: injecting two fingers into $node (ABS_MT max $maxx $maxy, screen ${sw}x${sh})"
        clear_evt
        # The kernel's own view of the injection, so a gesture that never became a touch is not
        # blamed on the wrapper: with these lines present and no touch line in logcat, the events
        # reached the kernel and not the window; with them absent, the injection never landed.
        # -tt gives getevent a terminal, so it writes each event as it reads it. Without one it writes to a
        # pipe, stdio buffers the output, and nothing reaches the file until the process exits: run
        # 47779697399 wrote 23 events into the node and the file stayed 0 bytes with a live pid, even
        # for a SYN_REPORT written straight to the node. (A reading of that run, to be confirmed by the
        # next one; the output has carriage returns, which the greps below do not care about.)
        ( "$ADB" shell -tt getevent -lt "$node" >"$OUT/ptouch-getevent.txt" 2>&1 & echo $! >"$OUT/ptouch-getevent.pid" )
        sleep 0.5
        # A capture that records nothing looks the same whether the node is the wrong one or the
        # capture never attached: run 47621934182 recorded a pid and a 0-byte file while the injection
        # side wrote 864 bytes. Prove the pipe before the gesture: a single tap goes through the
        # input stack, so a live getevent on the live touchscreen has to see it. The probe's own
        # events are dropped by the clear_evt below, so it cannot reach the two-pointer checks.
        # "adb shell input tap" is injected above the kernel (InputManager), so it never reaches
        # /dev/input and a live getevent recording nothing for it is EXPECTED, not a wrong node and not
        # a missing -t. That made the old probe read 0 bytes with a live pid. A SYN_REPORT written to
        # the node itself is read back by getevent. So this proves the CAPTURE PIPE only: it does not
        # show that a tap was observed, and not that the framework consumed any event.
        "$ADB" shell sendevent "$node" 0 0 0 >/dev/null 2>&1 || true
        evdev_live=0
        for _ in 1 2 3 4 5 6; do
          sleep 0.5
          if [ -s "$OUT/ptouch-getevent.txt" ]; then evdev_live=1; break; fi
        done
        if [ "$evdev_live" != 1 ]; then
          say "ptouch: getevent on $node recorded nothing after a SYN_REPORT written to that node, so this capture cannot answer anything; the nodes this image advertises:"
          grep -a -iE 'add device|name:' "$OUT/touchscreen.txt" 2>/dev/null | head -20 || true
        fi
        clear_evt
        # Two fingers a comfortable distance apart, moved, then lifted. The raw axis range and the
        # screen size come from the device, so the same fractions of the screen land in the same
        # place whatever the panel reports.
        python3 tools/device/touchscreen.py send "$node" "$maxx" "$maxy" "$sw" "$sh" \
          300 900 780 1500 >"$OUT/ptouch-sendevent.txt" 2>&1
        while read -r line; do "$ADB" shell $line >/dev/null 2>&1; done <"$OUT/ptouch-sendevent.txt"
        # The injected event count, in a file of its own. Run 47621934182's artifact had no taps.txt
        # at all, so "the event stream did not show two pointers" could not be told apart from "we
        # injected nothing"; this is the number the reader needs to answer that.
        {
          echo "ptouch: injected $(grep -c . "$OUT/ptouch-sendevent.txt" 2>/dev/null || echo 0) sendevent lines into $node (see ptouch-sendevent.txt)"
        } | tee -a "$OUT/taps.txt"
        sleep 1
        kill "$(cat "$OUT/ptouch-getevent.pid" 2>/dev/null)" 2>/dev/null || true
        kernel=$(grep -ac 'EV_ABS\|EV_KEY' "$OUT/ptouch-getevent.txt" 2>/dev/null || true)
        say "ptouch: the kernel reported ${kernel:-0} lines of the injection (see $OUT/ptouch-getevent.txt)"
        "$ADB" logcat -d -s ruu:* >"$OUT/ptouch-logcat.txt" 2>/dev/null || true
        say "ptouch: the window saw $(grep -ac 'touch: window' "$OUT/ptouch-logcat.txt" 2>/dev/null || echo 0) touch events, the surface saw $(grep -ac 'touch: surface' "$OUT/ptouch-logcat.txt" 2>/dev/null || echo 0) (see $OUT/ptouch-logcat.txt)"
        if [ "${evdev_live:-0}" != 1 ]; then
          # Not the app's fault and not the wrapper's: the capture itself saw nothing, so neither
          # ptouch assertion has a stream to judge. Named as the capture's failure so the next run
          # fixes getevent rather than the product.
          unproven "ptouch: getevent on $node recorded nothing after events written straight to that node, so the capture cannot answer; the event stream the two pointer checks read does not exist on this image (pid $(cat "$OUT/ptouch-getevent.pid" 2>/dev/null), 0 bytes recorded). This is a capture to fix, not a limit of the technique: the goal is a real two-pointer test and the route is sendevent, which already writes its lines (see taps.txt), so the open question is which node is live and whether -t is what the capture needs"
          # Nothing was injected, so there is no gesture on the screen to photograph. The stage
          # still has to account for the screen, and the true assertion there is that it did not
          # change. Run 47785432360 (v3, c095df30) shot the screen anyway on this image: the picture
          # came back byte-identical to after-launch.png and failed twice for a reason the run had
          # already named as unproven. Gate the picture on the injection, not the other way round.
          no_shot ptouch "the two-finger injection never landed on this image, so the screen cannot show a gesture"
        elif [ "${kernel:-0}" -eq 0 ]; then
          # Nothing reached the kernel, so nothing could reach the window: the gesture was never
          # injected. This image advertises twelve virtio_input_multi_touch nodes, and the one
          # chosen is not the live touchscreen - getevent on it saw zero lines while the injection
          # ran, and the window saw zero events. That is the node choice to fix, not a limit of the
          # technique: the injection side writes its sendevent lines (taps.txt records how many), so
          # the two-pointer test is wired up and misdirected rather than impossible. The pinch/rotate
          # maths is host-tested in tests/android_touch_multi.test.js.
          unproven "ptouch: the injection did not land - the injection reached no touchscreen this kernel reports on (0 lines on $node), so a two-finger gesture cannot be driven on this emulator; the pinch/rotate maths is host-tested (tests/android_touch_multi.test.js)"
          no_shot ptouch "the two-finger injection never landed on this image, so the screen cannot show a gesture"
        else
          ev=$(get chan_evt.txt)
          case "$ev" in
            *"down 0 "*"down 1 "*) pass "ptouch: two pointers arrived, as down 0 and down 1" ;;
            *) fail "ptouch: the event stream did not show two pointers ($ev)" ;;
          esac
          case "$ev" in
            *"up 0"*"up 1"*) pass "ptouch: both pointers lifted" ;;
            *) fail "ptouch: a pointer never lifted ($ev)" ;;
          esac
          # The gesture reached the app, so the screen is this stage's to photograph.
          shot_when ptouch
        fi
      fi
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
SUMMARY_PRINTED=1
say "$CHECKS assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven, $SHOTS screenshots"
say "launches that needed a second attempt: $SLOW_LAUNCHES"
say "evidence: $OUT"
[ "$FAILS" -eq 0 ] || exit 1
exit 0
