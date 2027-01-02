#!/bin/bash
# What the CI device job does once the emulator is up: install the APK, launch it, run every device
# script in the tree, and collect evidence whatever happens.
#
# This lives in a file, and the workflow calls it as one command, because android-emulator-runner
# runs each line of its `script:` input as a separate `sh -c`. A shell variable set on one line is
# gone on the next: the first run of this job failed at `mkdir -p "$out/screenshots" "$out/files"`
# with "Permission denied", because $out had vanished and mkdir was asked to create /screenshots and
# /files at the filesystem root. Every line here runs in one shell, so the variables hold.
#
# Contract: DEVICE_APK and DEVICE_PKG name the artifact's APK and its package; OUT is the evidence
# directory. ADB, if set, is the adb to use (default "adb").
set -uo pipefail

out="${OUT:-$PWD/device-evidence}"
adb="${ADB:-adb}"
apk="${DEVICE_APK:-}"
pkg="${DEVICE_PKG:-}"
# A frame time past this is not a slow emulator, it is a stopped one. Run 47598421268 reported
# 59980 ms, 36778 ms, 23221 ms and 6778 ms on an emulator that had wedged; a healthy one on
# swiftshader draws a static screen in tens of milliseconds, and even a busy boot stays under a
# few hundred. One second per frame is the point where no assertion on that screen can mean
# anything, so that is the line.
max_frame_ms="${MAX_FRAME_MS:-1000}"
# A percentile is only a frame duration when there are enough frames to take one from. Below this
# many the frame gate has NOT JUDGED THE RUN, and it says so in the verdict rather than in a warning
# (see frame_gate). The count is a precondition, not a footnote: a gate that cannot fire is not a
# gate that passed, and three frames is exactly the state a broken app is in.
min_frames="${MIN_FRAMES:-20}"
# Set by invalid_run; the run still finishes and says so in its last line.
invalid=""
# What the frame gate decided: ok, unproven (too few frames), unmeasured (no frame time), wedged.
# It is carried into the numbers notice so the state is readable where the numbers are.
frame_gate_state="not-run"

# The verdict is the one word the workflow's device gate reads, and every exit point writes one.
# Four states, four meanings: GREEN measured and passed; INVALID the world refused and we make no
# claim; RED measured and the product failed; PRECONDITION our own wiring was wrong, so nothing was
# measured. Only GREEN and INVALID may let a release through, and they are never the same thing.
# The file goes into the evidence directory when that exists and into RUNNER_TEMP when it does not,
# so "no verdict was written" can only mean this script died rather than chose to stop.
verdict_fallback="${RUNNER_TEMP:-/tmp}/device-verdict.txt"
write_verdict() { # write_verdict <STATE> <reason>: the word the gate reads, and the reason beside it
  local state="$1"; shift
  if printf '%s %s\n' "$state" "$*" > "$out/verdict.txt" 2>/dev/null; then
    rm -f "$verdict_fallback" 2>/dev/null || true
  else
    printf '%s %s\n' "$state" "$*" > "$verdict_fallback" 2>/dev/null || true
  fi
  echo "VERDICT: $state ($*)"
}

precondition() { # precondition <what>: our own wiring is wrong, and nothing was measured
  echo "::error::PRECONDITION: $*"
  write_verdict PRECONDITION "$*"
  exit 2
}

counts_line() { # counts_line: every row the run produced, and the unproven ones by name
  local passed=$((agg_checks - agg_fail - agg_skip - agg_unproven))
  # The script count is printed BESIDE the check count, because a total without the number of things
  # it summed is the number that read as the battery while covering one script.
  local line="scripts=${ran:-0} checks=${agg_checks} pass=${passed} fail=${agg_fail} skip=${agg_skip} unproven=${agg_unproven}"
  if [ "$agg_unproven" -gt 0 ]; then
    line="$line unproven_rows:$(printf '%s' "$agg_unproven_names" | sed 's/^ *//' | cut -c1-400)"
  fi
  printf '%s' "$line"
}

finish() { # finish: the one place a run that got to the end becomes a verdict
  if [ -n "$invalid" ]; then
    echo "RESULT: INVALID RUN ($invalid); the device verdicts above were produced anyway and are not evidence"
    echo "::error::RESULT: INVALID RUN ($invalid)"
    write_verdict INVALID "$invalid"
    exit 3
  fi
  # THE VERDICT READS THE ASSERTIONS, NOT ONLY THE EXIT CODES. Until this line changed, RED needed a
  # script that exited non-zero, so a script that printed FAIL and returned 0 was green: run
  # 52901135588 wrote "RESULT: GREEN (... checks=6 pass=4 fail=2 ...)" at 04:30:20 and run 52906108653
  # wrote "GREEN (... pass=3 fail=1 ...)" at 05:12:06, each with the failing assertion in the same log.
  # A gate whose green does not depend on the thing it counted is not a gate, and the numbers that
  # said otherwise were printed on the same line as the word.
  #
  # agg_fail is what every script reports about its own assertions; failed is what the shell says
  # about the script. Both are now required to be zero, and the two are named separately in the
  # message because they are different failures: a script that died, and a script that ran to the end
  # and disagreed with itself.
  if [ "${failed:-0}" -ne 0 ] || [ "${agg_fail:-0}" -ne 0 ]; then
    if [ "${failed:-0}" -ne 0 ]; then
      echo "::error::${failed} device script(s) failed; the evidence is in the device-tests-evidence artifact"
      write_verdict RED "${failed} device script(s) failed; $(counts_line)"
    else
      echo "::error::${agg_fail} assertion(s) failed while every script exited 0; a script that reports a failure and returns success is not a pass"
      write_verdict RED "${agg_fail} assertion(s) failed while every script exited 0; $(counts_line)"
    fi
    echo "RESULT: RED ($(counts_line))"
    exit 1
  fi
  # A run that ran NO script measured nothing, and a green over nothing is the defect this file
  # exists to prevent: run 50229908424 reported "GREEN (0 device script(s) ran; checks=0 pass=0
  # fail=0 skip=0 unproven=0)" because a restriction named a script the loop could not find. A
  # restriction that matches nothing is our wiring, not a product verdict, so it is a PRECONDITION
  # and it says which names it was given.
  # Same rule one level in: scripts that ran but reported no checks at all are a wiring failure, not
  # a pass. A green whose total is zero is how "checks=155" covered one script for months.
  if [ -n "${nosummary:-}" ]; then
    echo "::error::no summary line from:${nosummary} - those scripts ran and measured nothing, so this run's total is not the battery's"
    write_verdict PRECONDITION "no summary line from:${nosummary}"
    exit 2
  fi
  # A NAMED SCRIPT THAT SKIPPED IS NOT A PASS. The zero-assertion rule below only catches a run
  # where EVERY script measured nothing; this one catches the dispatch that named one script and got
  # a green over a skip, which is the shape that let the keyboard row go unmeasured inside a passing
  # run. The script did not decide it was not applicable - the wiring pointed it at the wrong app.
  if [ -n "${norun:-}" ]; then
    echo "::error::a script skipped instead of running:${norun} - a skip is not a pass, so this run measured nothing for it"
    write_verdict PRECONDITION "a script skipped instead of running:${norun}"
    exit 2
  fi
  if [ "${ran:-0}" -gt 0 ] && [ "${agg_checks:-0}" -eq 0 ]; then
    echo "::error::${ran} device script(s) ran and reported no checks at all, so nothing was measured"
    write_verdict PRECONDITION "${ran} device script(s) ran and reported no checks"
    exit 2
  fi
  if [ "${ran:-0}" -eq 0 ]; then
    echo "::error::no device script ran, so nothing was measured; this run says nothing about the product"
    write_verdict PRECONDITION "no device script ran (DEVICE_TEST_SCRIPTS='${DEVICE_TEST_SCRIPTS:-}')"
    exit 2
  fi
  # The parts beside the total, in the log and not only in the artifact: a total nobody can add up
  # from the page it is printed on is the number that read as the battery while covering one script.
  if [ -f "$out/scripts-counts.txt" ]; then
    echo "== per-script checks (script checks fail skip unproven)"
    while IFS= read -r l; do echo "   $l"; done < "$out/scripts-counts.txt"
  fi
  echo "RESULT: GREEN (${ran:-0} device script(s) ran; $(counts_line))"
  write_verdict GREEN "${ran:-0} device script(s) ran; $(counts_line)"
  exit 0
}

measured_failure() { # measured_failure <what>: the product was asked to work and did not
  # An invalid run that also fails early is still invalid: the world refused before the product was
  # asked anything, so this failure says nothing about the product.
  if [ -n "$invalid" ]; then finish; fi
  echo "::error::$*"
  write_verdict RED "$*"
  exit 1
}

if [ -z "$apk" ] || [ -z "$pkg" ]; then
  precondition "DEVICE_APK and DEVICE_PKG must both be set"
fi
if [ ! -f "$apk" ]; then
  precondition "the APK $apk does not exist"
fi

# The device has to stay awake and unlocked for the whole run. Run 47625734735 lost the ruu-side
# program mid-run because the emulator's screen timed out and the keyguard came up about 13 s into
# the program - the app went onPause/onStop, the frame stream stopped, and the program never printed
# past step 14. A device test that measures "the app is in front" while letting the device lock
# itself is measuring the screen timeout.
"$adb" shell svc power stayon true >/dev/null 2>&1 || true
"$adb" shell settings put system screen_off_timeout 600000 >/dev/null 2>&1 || true
"$adb" shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
"$adb" shell wm dismiss-keyguard >/dev/null 2>&1 || true
# Error and ANR dialogs are suppressed for the run. Run 47632425998 had
# `Application Not Responding: com.google.android.apps.nexuslauncher` holding input focus for the whole
# lane: our activity was still topResumed, so the harness saw nothing wrong, and every key press and
# activity start went to that dialog. A dialog from another app is not a fact about the wrapper, and a
# device this slow raises them on its own; suppressing them keeps the lane measuring the app.
"$adb" shell settings put global hide_error_dialogs 1 >/dev/null 2>&1 || true
"$adb" shell settings put secure anr_show_background 0 >/dev/null 2>&1 || true

mkdir -p "$out/screenshots" "$out/files" || {
  precondition "cannot create the evidence directory $out"
}

# ---- is this emulator capable of producing evidence at all? -------------------------------
# Run 47598421268 reported twenty product failures and the app had done nothing wrong: the emulator
# was wedged (EGL frame times of 59980 ms, 36778, 23221 and 6778 ms), the Pixel Launcher had ANR'd on
# top of it, and the document picker was left open behind that dialog. Every assertion after the
# first was read against a frozen screen. A run that cannot produce evidence has to say so in one
# line and stop, instead of spending ten minutes producing evidence that means nothing.
# The platform's own report is kept whole, because the one number that decides whether a run counts
# must never be the only thing kept. Run 47602158994 printed 4950 ms from a percentile and the app's
# own logcat showed its worst frame that run was 1028 ms, and the raw output was not saved, so the
# number could not be checked after the fact. gfxinfo is dumped once into the evidence directory and
# every reader below reads that file.
gfxinfo_dump() { # gfxinfo_dump: the platform's frame report for $pkg, into the evidence directory
  "$adb" shell dumpsys gfxinfo "$pkg" 2>/dev/null | tr -d '\r' > "$out/gfxinfo.txt" || true
}

frame_time_ms() { # frame_time_ms: the worst frame percentile in $out/gfxinfo.txt, in ms
  awk '
    /percentile:/ { for (i = 1; i <= NF; i++) if ($i ~ /^[0-9]+ms$/) { v = $i; sub(/ms$/, "", v); if (v + 0 > max) max = v + 0 } }
    END { if (max == "") print "unmeasurable"; else print max }' "$out/gfxinfo.txt"
}

frames_rendered() { # frames_rendered: how many frames the platform says $pkg drew, or nothing
  sed -n 's/^Total frames rendered: *\([0-9][0-9]*\).*/\1/p' "$out/gfxinfo.txt" | head -1
}

front_window() { # front_window: the window the platform says has the focus
  "$adb" shell dumpsys window 2>/dev/null | tr -d '\r' | sed -n 's/^ *mCurrentFocus=//p' | head -1
}

anr_dialog() { # anr_dialog: the not-responding dialog the window manager knows about, if any
  # mCurrentFocus is not enough: run 47602158994 had "Pixel Launcher isn't responding" on screen and
  # mCurrentFocus still named the launcher's activity window, so the dialog was invisible to the gate
  # that exists to see it. The window list names the dialog itself.
  "$adb" shell dumpsys window windows 2>/dev/null | tr -d '\r' \
    | grep -m1 -E "(Application Not Responding|isn't responding|is not responding)" | sed 's/^ *//'
}

front_gate() { # front_gate: a modal that is not our app is already the whole story
  local fw dlg; fw=$(front_window)
  echo "focused window: ${fw:-none}"
  case "$fw" in
    *"Application Not Responding"*|*"isn't responding"*)
      invalid_run "an ANR dialog has the focus, so every check below would measure it ($fw)" ;;
  esac
  dlg=$(anr_dialog)
  if [ -n "$dlg" ]; then
    echo "not-responding dialog on screen: $dlg"
    invalid_run "a not-responding dialog is on screen, so every check below would measure it ($dlg)"
  fi
}

frame_gate() { # frame_gate: is the emulator drawing at a rate that makes a screen worth reading?
  gfxinfo_dump
  local ft frames
  ft=$(frame_time_ms)
  frames=$(frames_rendered)
  # The raw lines go in the log next to the number they produce, not only into the artifact.
  sed -n -e '/percentile:/p' -e '/Total frames rendered/p' "$out/gfxinfo.txt" 2>/dev/null | sed 's/^ */  /' | head -8 || true
  echo "frame time: $ft ms from ${frames:-0} frames (the threshold is $max_frame_ms ms, and a percentile is only a frame duration past $min_frames frames)"
  # THE GATE HAS THREE WAYS TO NOT PASS, AND ALL THREE ARE NOW THE SAME KIND OF THING: this run
  # cannot say the emulator was drawing, so its frame numbers are not evidence. That state used to
  # be a ::warning:: in two of the three cases, which is how run 53222323510 came back GREEN with
  # "only 3 frame(s) in gfxinfo.txt, so 4950 ms is a percentile over too few frames" - a frame gate
  # that did not fire being read as a frame gate that held. Three frames is precisely the state a
  # broken app is in, so the count is a PRECONDITION: below it the gate has judged nothing.
  #
  # This does NOT stop the battery. invalid_run marks the run and lets every script run to its own
  # verdict, which is the difference between this and the old exit 3 that made four dispatches
  # produce no device verdict at all: the numbers are still measured and still land in the artifact,
  # and the one thing that changes is that the run cannot end GREEN over a gate that never judged.
  case "$ft" in
    unmeasurable)
      frame_gate_state="unmeasured"
      invalid_run "the frame gate cannot judge this run: the platform reported no frame time for $pkg at all, so a wedged emulator cannot be told from an idle app and no frame number here is evidence. The ANR check and the per-check front guard in the device scripts are what is left" ;;
    *)
      if [ "${frames:-0}" -lt "$min_frames" ]; then
        # Run 47602158994: 4950 ms, three heads in a row, to the millisecond, on a package that had
        # drawn a handful of frames and whose own logcat reported a 1028 ms worst frame. A percentile
        # over a handful of frames is not a frame duration - and it is not a pass either. The number
        # is reported, the scripts still run, and the run ends INVALID rather than GREEN.
        frame_gate_state="unproven"
        invalid_run "the frame gate cannot judge this run: ${frames:-0} frame(s) in $out/gfxinfo.txt is fewer than the $min_frames a percentile needs before it is a frame duration, so $ft ms says nothing about whether this emulator was wedged. The battery below still ran; its checks are in the log, and the frame number is not evidence"
      elif [ "$ft" -gt "$max_frame_ms" ]; then
        frame_gate_state="wedged"
        invalid_run "emulator frame time $ft ms over $frames frames (threshold $max_frame_ms ms)"
      else
        frame_gate_state="ok"
      fi ;;
  esac
}

invalid_run() { # invalid_run <what>: nothing here can be read as a product verdict
  # This used to exit 3 here, and that is why four dispatches produced no device verdict: the gate
  # fired before the first device script, so the bridge and lifecycle checks never ran. It now marks
  # the run invalid, keeps the evidence, and lets the scripts run to their own verdict; the exit code
  # and the last line of the log still say the run is invalid.
  invalid="$*"
  echo "INVALID RUN: $*"
  echo "::error::INVALID RUN: $*"
  {
    echo "INVALID RUN: $*"
    echo "focused window: $(front_window)"
    echo "frame time: $(frame_time_ms) ms from $(frames_rendered) frames (the threshold is $max_frame_ms ms)"
  } > "$out/invalid-run.txt"
  "$adb" shell dumpsys activity activities > "$out/invalid-run-activities.txt" 2>/dev/null || true
  "$adb" logcat -d > "$out/invalid-run-logcat.txt" 2>/dev/null || true
  "$adb" exec-out screencap -p > "$out/screenshots/invalid-run.png" 2>/dev/null || true
}

# A DEVICE THAT NEVER APPEARS IS THE HARNESS, NOT THE PRODUCT. These were bare `wait-for-device`
# calls with no failure path: at e69d1c94 the job could not install an emulator at all - no emulator
# binary, adb offline - and the gate went on to print "RED: the product was measured and failed" over
# a screenshot byte-identical to the app's own screen, because the screen it compared against was
# captured from the same dead display. Nothing was measured and the machinery said the product failed.
#
# Bounded, and the elapsed time is printed: an unbounded wait is how a job sits until its wall clock
# and reports the clock as the product's fault.
device_state() { "$adb" devices 2>/dev/null | awk 'NR>1 && NF>1 {print $2; exit}'; }
wait_for_device() { # wait_for_device <what>
  local t0 limit="${ADB_WAIT_S:-180}" st
  t0=$(date +%s)
  while :; do
    st=$(device_state)
    if [ "$st" = "device" ]; then
      echo "== $1: adb reports a device after $(( $(date +%s) - t0 ))s"
      return 0
    fi
    if [ $(( $(date +%s) - t0 )) -ge "$limit" ]; then
      invalid_run "no emulator device appeared within ${limit}s (adb devices last said '${st:-nothing}'), so nothing below was measured"
      return 1
    fi
    sleep 2
  done
}
if ! command -v "$adb" >/dev/null 2>&1; then
  invalid_run "adb ('$adb') is not on this runner, so no device can be driven and nothing was measured"
fi
wait_for_device "before root" || true
"$adb" root >/dev/null 2>&1 || true
wait_for_device "after root" || true

# Before the install, and before anything is asserted: a modal that is not our app is already the
# whole story, and it costs one dumpsys to find out.
echo "== focused window before anything runs"
front_gate

echo "== installing $apk"
if ! "$adb" install -r "$apk"; then
  "$adb" logcat -d > "$out/logcat.txt" 2>/dev/null || true
  measured_failure "adb install failed for $apk"
fi

# The emulator grants nothing by default, and a wrapper that answers "notify_denied" is telling the
# truth about the platform, not failing a test. Grant what the bridge script exercises and print each
# result: a grant that silently did nothing would look exactly like a product bug three lines later.
echo "== granting the runtime permissions the bridge script exercises"
for perm in android.permission.POST_NOTIFICATIONS android.permission.RECORD_AUDIO android.permission.CAMERA; do
  if "$adb" shell pm grant "$pkg" "$perm" 2>&1; then
    echo "granted $perm"
  else
    echo "::warning::pm grant $perm was refused (a permission the APK does not declare cannot be granted)"
  fi
done
"$adb" shell dumpsys package "$pkg" 2>/dev/null | grep -E "granted=true" | sed 's/^ */  /' | head -20 || true

# The APK arrives from the android-examples job, so the dex inside it is whatever that job built. If
# it is not the tree's wrapper dex, every wrapper assertion here is testing an older Java than the
# one in the repository, and the log should say so before the failures are read as product bugs.
echo "== wrapper dex: the APK's, against the tree's"
apkdex=$(unzip -p "$apk" classes.dex 2>/dev/null | sha256sum | cut -d' ' -f1)
if [ -f compiler/backend/apk/wrapper/classes.dex ]; then
  treedex=$(sha256sum compiler/backend/apk/wrapper/classes.dex | cut -d' ' -f1)
  echo "apk  classes.dex $apkdex"
  echo "tree classes.dex $treedex"
  if [ "$apkdex" != "$treedex" ]; then
    echo "::warning::the APK's classes.dex is not the tree's wrapper dex: wrapper assertions here test the APK's Java, not this tree's"
  fi
else
  echo "apk  classes.dex $apkdex (no tree dex to compare)"
fi

# What the platform thinks of the components in that APK. A service whose manifest declares
# android:permission can still be refused by JobScheduler if the parsed ServiceInfo carries no
# permission, and those two are different bugs with different fixes: this line is what tells them
# apart, so it goes into the evidence rather than being asked for again later.
echo "== the installed package's components, as the platform parsed them"
# grep on the device, not on the host: the whole `dumpsys package` redirected into a file came back
# cut short after the Activity Resolver Table (4 KB in run 47598421268), so the Package [...] section
# where the services live never arrived and the question this exists to answer went unanswered.
# -E, not a bare `\|`: the grep here runs on the device, and toybox grep is POSIX basic, where `\|` is
# not alternation. Run 47600951226 wrote a 0-byte dumpsys-jobservice.txt because of exactly that, and a
# capture that silently matches nothing is the same failure as a capture that silently truncates.
# Run 47621934182 then wrote a 3-byte file containing `66`: both greps matched nothing and the only
# line that landed was a bare byte count, which reads like a dump to anyone who does not open it.
# Every section below is labelled and printed even when it is empty, so an empty answer says what it
# is instead of looking like evidence.
{
  echo "== what the platform parsed for $pkg: service entries"
  "$adb" shell "dumpsys package $pkg | grep -E -n -B2 -A6 'RuuJobService|JobService'" 2>&1 || true
  echo "== the same dump, every permission= line"
  "$adb" shell "dumpsys package $pkg | grep -E -n -A2 'permission='" 2>&1 || true
  echo "== dumpsys activity services $pkg, every line (a filtered version of this once matched nothing)"
  "$adb" shell dumpsys activity services "$pkg" 2>&1 || true
  echo "== dumpsys jobscheduler, the blocks that mention $pkg"
  "$adb" shell "dumpsys jobscheduler | grep -E -n -B3 -A12 '$pkg'" 2>&1 || true
  echo "== dumpsys jobscheduler totals"
  "$adb" shell "dumpsys jobscheduler | grep -E 'Registered|Total|JOB #'" 2>&1 | head -20 || true
  echo "== end of dumps"
} > "$out/dumpsys-jobservice.txt" 2>&1 || true
if [ ! -s "$out/dumpsys-jobservice.txt" ]; then
  echo "::warning::the whole component dump came back empty, so nothing here says whether the job service carries its permission"
fi
cat "$out/dumpsys-jobservice.txt" 2>/dev/null | head -40 || true

echo "== launching $pkg"
if ! "$adb" shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; then
  act=$("$adb" shell cmd package resolve-activity --brief "$pkg" 2>/dev/null | tail -1 | tr -d '\r')
  if [ -n "$act" ]; then "$adb" shell am start -n "$act" >/dev/null 2>&1 || true; fi
fi
sleep 5
if [ -z "$("$adb" shell pidof "$pkg" 2>/dev/null | tr -d '\r')" ]; then
  "$adb" logcat -d | tail -200
  "$adb" logcat -d > "$out/logcat.txt" 2>/dev/null || true
  "$adb" exec-out screencap -p > "$out/screenshots/launch-failed.png" 2>/dev/null || true
  measured_failure "$pkg is not running five seconds after launch: it either crashed or never started"
fi
"$adb" exec-out screencap -p > "$out/screenshots/after-launch.png" 2>/dev/null || true

# The app has drawn, so there is finally a frame time to read. A frame time cannot be measured
# before something renders, which is why this sits here and not above the install: this is the
# earliest moment the number exists, and it is still before a single assertion runs.
echo "== is this emulator producing frames at all"
front_gate
frame_gate

# What this image actually carries. The device lane runs an ATD image, which has no launcher, no
# SystemUI and no Settings app by design; a check that drives one of those would read as a product
# failure, so the log names what is missing before the scripts run.
echo "== what this image has"
has_settings=0
# One package query, retried, and never read as an answer when it is empty. Run 47627138595's device
# was starved enough that `pm list packages` returned nothing at all, and this loop then reported
# com.android.settings, com.android.documentsui AND com.android.systemui as absent - a google_apis
# image that plainly has all three. Absence of an answer is not absence of the app; the same mistake
# as a skip that reads as a pass.
pkgs=$("$adb" shell pm list packages 2>/dev/null | tr -d '\r')
i=0
while [ -z "$pkgs" ] && [ "$i" -lt 5 ]; do
  i=$((i+1)); sleep 3
  pkgs=$("$adb" shell pm list packages 2>/dev/null | tr -d '\r')
done
if [ -z "$pkgs" ]; then
  echo "UNKNOWN: the device never answered 'pm list packages', so no package can be called present or absent here"
  has_settings=-1
fi
for p in com.android.settings com.android.documentsui com.android.systemui; do
  if printf '%s\n' "$pkgs" | grep -qx "package:$p"; then
    echo "present $p"
    if [ "$p" = "com.android.settings" ]; then has_settings=1; fi
  elif [ "$has_settings" -eq -1 ]; then
    echo "unknown $p (the package query never answered)"
  else
    echo "absent  $p"
  fi
done

# What the app has written so far, before any device script touches it. A missing file here is not a
# timing problem in a script: it is a file the wrapper never wrote, and the two look identical from
# an empty assertion.
echo "== the app's files/ right after launch"
"$adb" shell run-as "$pkg" ls -la files 2>&1 | head -30 || true

ran=0
failed=0
# The aggregate. A run's last line has to be tellable from an all-pass run: eleven passes and three
# unproven is not the same run as fourteen passes, and the gate reads one word, so the word carries
# the counts and names the unproven rows. Without this a green verdict was identical whether every
# row was observed or a third of them were not, which is how "a check that could not run" became a
# pass in the first place.
agg_checks=0; agg_fail=0; agg_skip=0; agg_unproven=0; agg_unproven_names=""
# THE NUMBERS A DEVICE RUN MEASURES HAVE TO BE READABLE WITHOUT A TOKEN. Every script prints its
# measurements with say, so they reach the step log - and a step log needs authentication, exactly as
# the evidence artifact does. A lane without a token therefore gets a verdict and no numbers: run
# 53121643269's kit job was GREEN and its four millisecond values existed in three places none of which
# that lane could open (artifact zip 401, job log 403, run log 403). Annotations are the one channel
# that is public, so each script's measurement lines are collected here and emitted once at the end as
# a single notice - one annotation rather than one per line, because GitHub caps annotations per step.
ann_numbers=""
# DEVICE_TEST_SCRIPTS restricts the run to the scripts it names (space separated basenames, or full
# paths). The pull_request bridge gate runs ONE script - the one that drives the wrapper through the
# channel, which is where a codegen change shows up first - because eight scripts is a main-push
# battery and one script is what fits inside a pull request's wall clock. Unset means the battery,
# which is what every main push runs. A name that is not in the tree is a precondition failure rather
# than a silent skip: a gate asked to run one script and running none is the defect this whole file
# exists to prevent.
device_scripts="${DEVICE_TEST_SCRIPTS:-}"
if [ -n "$device_scripts" ]; then
  for want_s in $device_scripts; do
    case "$want_s" in tools/*) named="$want_s" ;; *) named="tools/$want_s" ;; esac
    if [ ! -f "$named" ]; then
      echo "::error::DEVICE_TEST_SCRIPTS names $named, which is not in this tree, so nothing was measured"
      precondition "DEVICE_TEST_SCRIPTS names $named, which is not in this tree"
    fi
  done
  echo "== this run is restricted to: $device_scripts"
  battery=""
  for want_s in $device_scripts; do
    case "$want_s" in tools/*) battery="$battery $want_s" ;; *) battery="$battery tools/$want_s" ;; esac
  done
  battery="${battery# }"
else
  # THE KEYBOARD SUITE IS IN THE BATTERY, because it was in nothing: the nightly ran ten scripts and
  # none of them touched the IME, so the one row about the keyboard inset was measured only when
  # somebody dispatched it by hand - and a dispatch of it was the shape that skipped and went green.
  # It closes with a COMPARE line (surface height down, up, down again) rather than with a word, and
  # that line exists in a run or the row was not measured.
  battery="tools/device-tests-bridge.sh tools/device-tests-lifecycle.sh tools/device-tests-tls.sh tools/device-tests-camera-loop.sh tools/device-tests-splash.sh tools/device-tests-callwatch.sh tools/device-tests-zip.sh tools/device-tests-regex.sh tools/device-tests-asset.sh tools/device-tests-msgapp.sh tools/device-tests-kbd.sh"
fi
for s in $battery; do
  if [ ! -f "$s" ]; then
    echo "SKIP $s (not in this tree)"
    echo "skipped $s: not in this tree" >> "$out/scripts.txt"
    continue
  fi
  ran=$((ran + 1))
  # Each script drives its own example, and this loop used to hand both of them the one package the
  # job installed. The lifecycle suite was therefore given dev.ruu.bridgedevice and answered "0 passed,
  # 0 failed, 0 unproven (skipped: dev.ruu.bridgedevice is not dev.ruu.lifecycle)" - a run reporting a suite
  # it never ran. Build the APK for this script's own example, install it, and give the script that
  # package; a build that fails is this script's failure, not a reason to run it against something
  # else and call the result a pass.
  script_example=""
  # Flags this script's example needs at build time. The TLS example is the only one that calls
  # net::, so it is the only one that needs --net-allow: without it the compiler links no BearSSL and
  # the app would come back with a plain refusal on the device instead of a handshake.
  script_flags=""
  # The camera loop watches frames for a while before it reports, so it gets its own wall clock
  # instead of the 600 s the other scripts run under.
  script_timeout=600
  case "$(basename "$s")" in
    device-tests-bridge.sh) script_example="examples/bridge-device" ;;
    device-tests-lifecycle.sh) script_example="examples/android-lifecycle" ;;
    device-tests-tls.sh) script_example="examples/android-tls"; script_flags="--net-allow=example.com" ;;
    device-tests-camera-loop.sh) script_example="examples/camera-loop"; script_timeout=1500 ;;
    device-tests-splash.sh) script_example="examples/splash-demo" ;;
    device-tests-callwatch.sh) script_example="examples/call-watch" ;;
    # The two vendored-library suites: each drives its own app, which is the only place miniz and
    # PCRE2 are exercised on the phone's own linker.
    device-tests-zip.sh) script_example="examples/android-zip" ;;
    device-tests-regex.sh) script_example="examples/android-regex" ;;
    # The app's own packaged files: assets/ in the APK, read back through the wrapper.
    device-tests-asset.sh) script_example="examples/asset-probe" ;;
    device-tests-msgapp.sh) script_example="examples/msgapp"; script_timeout=600 ;;
    # The keyboard inset: examples/todo-app is the app that reads the keyboard, and its window is
    # edge-to-edge (fullscreen in ruu.json), which is the case where the IME does not resize the
    # window and the surface has to be padded by the wrapper instead.
    device-tests-kbd.sh) script_example="examples/todo-app"; script_timeout=600 ;;
    # THE BIOMETRIC ROW AND ITS ENROLLED TWIN. Both drive examples/biokey-probe; the enrolled one is
    # the same script with RUU_BIOMETRIC_ENROLL=1 exported, because the ask needs a file to live in
    # rather than a dispatch input. Without these two lines the loop hands either script the package
    # the job installed, the script skips for the wrong package, and with this tree's rule that skip
    # is a PRECONDITION - so the entry is what makes a dispatch of the row measure anything.
    device-tests-biokey.sh) script_example="examples/biokey-probe"; script_timeout=600 ;;
    device-tests-biokey-enrolled.sh) script_example="examples/biokey-probe"; script_timeout=600 ;;
    # THE KIT BENCH. It measures the shadow's two writers and the path filler on the phone, in one
    # process, and prints five lines the script reads; the APK it installs is this example, so the
    # entry is what lets a dispatch name the bench rather than hand it whatever package the job
    # happened to install.
    device-tests-kit.sh) script_example="examples/kit-bench"; script_timeout=600 ;;
  esac
  script_pkg="$pkg"
  script_apk="$apk"
  if [ -n "$script_example" ]; then
    script_pkg=$(node -e "process.stdout.write(String(require('./$script_example/ruu.json').package||''))" 2>/dev/null)
    if [ -z "$script_pkg" ]; then
      echo "::error::$s: $script_example/ruu.json does not name a package, so this script cannot be pointed at its own example"
      failed=$((failed + 1))
      continue
    fi
    if [ "$script_pkg" != "$pkg" ]; then
      apkdir="$out/$(basename "$s" .sh)-apk"
      echo "== building $script_example for $script_pkg"
      if ! node bin/ruu.js build android "$script_example/main.ruu" --type=debug-apk $script_flags --out="$apkdir" > "$out/$(basename "$s" .sh)-build.log" 2>&1; then
        echo "::error::$s: $script_example did not build (log in $(basename "$s" .sh)-build.log)"
        failed=$((failed + 1))
        continue
      fi
      script_apk=$(ls "$apkdir"/*.apk 2>/dev/null | head -1)
      if [ -z "$script_apk" ] || ! "$adb" install -r "$script_apk" > "$out/$(basename "$s" .sh)-install.log" 2>&1; then
        echo "::error::$s: $script_example built no installable APK (log in $(basename "$s" .sh)-install.log)"
        failed=$((failed + 1))
        continue
      fi
      echo "== installed $script_pkg from $script_example"
    fi
  fi
  echo "== running $s (package $script_pkg)"
  # The scripts' own contract is PACKAGE / OUT / ADB (tools/device-tests-bridge.sh documents it);
  # RUU_DEVICE_* is passed too so a script written against the job's naming also works. OUT points
  # into the evidence directory, so whatever a script writes lands in the artifact.
  # files_permission is the one check that drives the Settings app, and this image does not have
  # one: the intent resolves to nothing, our activity stays in front, and the front guard would
  # report it as a product failure. Leave the check out and say so, rather than turning a missing
  # app into a red line about the wrapper.
  only=""
  if [ "$has_settings" -eq 0 ] && grep -q 'want_check files_permission' "$s"; then
    only=$(grep -o 'want_check [a-z_]*' "$s" | awk '{print $2}' | sort -u | grep -v '^files_permission$' | tr '\n' ' ')
    echo "SKIP files_permission (this image has no com.android.settings, so the Settings app it drives does not exist)"
    echo "skipped files_permission: this image has no Settings app" >> "$out/scripts.txt"
  fi
  # Every line carries the wall clock. The step lines had no time in them at all, so run
  # 47598421268's log could not be lined up against the logcat it was being read with; the device
  # and this runner share a clock, so the two now interleave.
  PACKAGE="$script_pkg" OUT="$out" ADB="$adb" ONLY="$only" RUU_DEVICE_TRACE=1 \
    RUU_DEVICE_PACKAGE="$script_pkg" RUU_DEVICE_APK="$script_apk" RUU_DEVICE_OUT="$out" \
    timeout "$script_timeout" bash "$s" 2>&1 \
    | while IFS= read -r line || [ -n "$line" ]; do printf '%(%H:%M:%S)T %s\n' -1 "$line"; done \
    > "$out/$(basename "$s" .sh).log"
  rc=${PIPESTATUS[0]}
  cat "$out/$(basename "$s" .sh).log"
  # THE MEASUREMENT LINES, collected for the public notice. The pattern is the convention the scripts
  # already follow rather than a new one: an uppercase label followed by a space or a colon (COMPARE,
  # TAP, ROTATION, HIDDEN, DOWN, UP), a kit_* bench line, or a result line - and a line with a digit in
  # it, so "kit_bench ready" (which says the program loaded, not how fast) is not reported as a number.
  # The PASS, FAIL, SKIP and UNPROVEN lines are excluded: they are verdicts, and there are hundreds.
  # Six per script, so one noisy script cannot
  # crowd the notice out, and the label is prefixed so a number is never read without the suite it came
  # from. A script that prints none contributes nothing, which is itself visible in the notice.
  # THE DIGIT TEST IS ON THE LINE WITHOUT ITS TIMESTAMP, and that is not a detail. The filter accepts
  # an optional "HH:MM:SS " prefix, so `grep '[0-9]'` over the whole line was satisfied by the CLOCK:
  # a timestamped "kit_bench ready" passed the digit test and was reported as a number, which is the
  # one line this filter exists to drop. Tested both ways below the line - with the timestamp the old
  # form kept "kit_bench ready" and this one drops it, and neither form drops a real measurement.
  ann_numbers="$ann_numbers$(grep -aE '^([0-9]{2}:[0-9]{2}:[0-9]{2} )?([A-Z][A-Z0-9_]{2,}[ :]|kit_[a-z_]+ |== result:|[0-9]+ assertions, )' "$out/$(basename "$s" .sh).log" 2>/dev/null \
    | grep -avE '^([0-9]{2}:[0-9]{2}:[0-9]{2} )?(PASS|FAIL|SKIP|UNPROVEN)\b' \
    | awk '{ p = $0; sub(/^[0-9][0-9]:[0-9][0-9]:[0-9][0-9] /, "", p); if (p ~ /[0-9]/) print }' \
    | head -6 \
    | sed "s/^/$(basename "$s" .sh): /" | tr '\n' '|')"
  # This script's own summary line is the one place it states what it observed. A script that
  # reached no summary at all is not zero of everything: it is one unproven row, named.
  slog="$out/$(basename "$s" .sh).log"
  # TWO SUMMARY FORMATS, AND ONLY ONE OF THEM USED TO BE READ. The bridge script closes with
  # "155 assertions, 2 failed, 5 skipped, 12 unproven"; the other seven close with
  # "== result: 1220 passed, 0 failed, 0 skipped, 0 unproven" or "== 3 passed, 0 failed, 0 skipped".
  # The extraction matched only the first, so for the other seven it fell into the no-summary branch
  # and added ONE UNPROVEN ROW AND NO CHECKS - which is how run 50224644880 reported the battery as
  # "checks=155 pass=129 fail=2 skip=5 unproven=19" when 155 was the bridge script's own count, the
  # seven others contributed zero checks, and the "19 unproven" was that script's 12 plus one
  # placeholder for each of the seven that could not be parsed. The headline number the release claim
  # rests on has never covered more than one of the eight scripts.
  summary=$(grep -aE '[0-9]+ assertions, [0-9]+ failed, [0-9]+ skipped, [0-9]+ unproven' "$slog" 2>/dev/null | tail -1)
  scounts=""
  if [ -n "$summary" ]; then
    scounts=$(printf '%s' "$summary" | sed -E 's/.* ([0-9]+) assertions, ([0-9]+) failed, ([0-9]+) skipped, ([0-9]+) unproven.*/\1 \2 \3 \4/')
  else
    # THREE FORMATS, NOT TWO. device-tests-splash.sh closes with a bare "N passed, M failed, K skipped"
    # - no "==", no "unproven" - so a parser that insisted on the "== " prefix scored it as a script
    # with no summary line: one unproven row and no checks, inside a healthy total of 1437. That is
    # how a script can assert nothing for months while the battery reads green.
    # AND THE BARE FORM ARRIVES WITH A TIMESTAMP IN FRONT OF IT. The device scripts write through a
    # logger that prefixes every line with HH:MM:SS, so splash's closing line is
    # "14:53:07 7 passed, 0 failed, 0 skipped" - and the anchored pattern below matched nothing,
    # which is how the first main push after this parser landed (run 50316694624) reported
    # "no summary line from: device-tests-splash" for a script that had in fact reported 7 passed,
    # 0 failed, 0 skipped. The prefix is optional here rather than stripped first, so the anchored
    # form still matches when a script writes straight to stdout.
    summary=$(grep -aE '(^| )== (result: )?[0-9]+ passed, [0-9]+ failed, [0-9]+ skipped' "$slog" 2>/dev/null | tail -1)
    if [ -z "$summary" ]; then
      summary=$(grep -aE '^([0-9]{2}:[0-9]{2}:[0-9]{2} )?[0-9]+ passed, [0-9]+ failed, [0-9]+ skipped' "$slog" 2>/dev/null | tail -1)
    fi
    if [ -n "$summary" ]; then
      p_n=$(printf '%s' "$summary" | sed -nE 's/.*== (result: )?([0-9]+) passed.*/\2/p')
      [ -n "$p_n" ] || p_n=$(printf '%s' "$summary" | sed -nE 's/^([0-9]{2}:[0-9]{2}:[0-9]{2} )?([0-9]+) passed.*/\2/p')
      f_n=$(printf '%s' "$summary" | sed -nE 's/.* ([0-9]+) failed.*/\1/p')
      k_n=$(printf '%s' "$summary" | sed -nE 's/.* ([0-9]+) skipped.*/\1/p')
      u_n=$(printf '%s' "$summary" | sed -nE 's/.* ([0-9]+) unproven.*/\1/p'); [ -n "$u_n" ] || u_n=0
      # This format states passes, not assertions, so the script's check count is the four added up.
      scounts="$((p_n + f_n + k_n + u_n)) $f_n $k_n $u_n"
    fi
  fi
  if [ -n "$scounts" ]; then
    set -- $scounts
    agg_checks=$((agg_checks + $1))
    agg_fail=$((agg_fail + $2))
    agg_skip=$((agg_skip + $3))
    agg_unproven=$((agg_unproven + $4))
    printf '%s %s %s %s %s\n' "$(basename "$s" .sh)" "$1" "$2" "$3" "$4" >> "$out/scripts-counts.txt"
    # A SKIPPED ROW IS A ROW THAT DID NOT MEASURE, and the verdict absorbs it as not-a-failure: the
    # camera row went from skip=5 to skip=7 between two runs of the same script, both GREEN, because
    # fail() converts to a skip when the top window is not ours. So the names go on the page: a row
    # that stops measuring then shows up as a named absence instead of a count that drifts.
    # A SCRIPT THAT SKIPPED EVERYTHING DID NOT RUN ITS SUITE, and a run that names it must not come
    # back green with nothing measured. device-tests-kbd.sh skips in one line when the installed
    # package is not dev.ruu.todoapp, which is exactly what a dispatch that names the script and
    # leaves the example at the bridge demo produces: the run reported GREEN with no COMPARE line
    # anywhere in it. Zero assertions beside at least one skip is the signature - the suite said
    # "this is not my app" and measured nothing - and it is a PRECONDITION, because the wiring is
    # what is wrong, not the product. Named here with the script and its own skip line, so the
    # verdict says which script and why instead of only that something was skipped.
    if [ "$1" -eq 0 ] && [ "$3" -gt 0 ]; then
      norun="${norun:-} $(basename "$s" .sh) ($(grep -a -m1 'SKIP ' "$slog" 2>/dev/null | sed -E 's/^[0-9:]+ +SKIP:? +//' | cut -c1-110))"
    fi
    sskip=$(grep -a 'SKIP ' "$slog" 2>/dev/null | sed -E 's/^[0-9:]+ +SKIP +//' | cut -c1-60 | tr '\n' ';')
    [ -n "$sskip" ] && printf '%s skipped: %s\n' "$(basename "$s" .sh)" "$sskip" >> "$out/scripts-counts.txt"
    # UNPROVEN rows are named for the same reason a skip is: a row that did not measure must be
    # visible in the verdict it did not contribute a pass to.
    sunp=$(grep -a 'UNPROVEN ' "$slog" 2>/dev/null | sed -E 's/^[0-9:]+ +UNPROVEN +//' | cut -c1-60 | tr '\n' ';')
    [ -n "$sunp" ] && printf '%s unproven: %s\n' "$(basename "$s" .sh)" "$sunp" >> "$out/scripts-counts.txt"
  else
    # A SCRIPT THAT RAN AND REPORTED NOTHING IS A PRECONDITION, NOT AN UNPROVEN ROW. The run-level
    # check cannot see this one: device-tests-splash.sh reported no summary line for months inside a
    # battery that read "checks=1437 pass=1417", contributing zero of those checks. A battery is only
    # as real as its smallest contributor, so the run fails and names the script.
    echo "::error::$s ran and reported no summary line, so its checks are not in this run's total; a script that measures nothing is a precondition failure, not an unproven row"
    nosummary="${nosummary:-} $(basename "$s" .sh)"
    printf '%s 0 0 0 1\n' "$(basename "$s" .sh)" >> "$out/scripts-counts.txt"
  fi
  unames=$(grep -a 'UNPROVEN ' "$slog" 2>/dev/null | sed -E 's/^[0-9:]+ +UNPROVEN +//' | head -3 | tr '\n' ';')
  [ -n "$unames" ] && agg_unproven_names="$agg_unproven_names $unames"
  # A script that ignored OUT and wrote ./device-evidence still gets its evidence into the artifact.
  if [ -d "device-evidence" ]; then
    cp -a "device-evidence/." "$out/" 2>/dev/null || true
  fi
  if [ "$rc" -eq 124 ]; then
    echo "::error::$s was still running after 600 seconds and was killed"
    echo "== last 60 lines of $s"
    tail -60 "$out/$(basename "$s" .sh).log"
    failed=$((failed + 1))
  elif [ "$rc" -ne 0 ]; then
    echo "::error::$s exited $rc; its last 60 lines follow, the whole log is in the artifact"
    echo "== last 60 lines of $s"
    tail -60 "$out/$(basename "$s" .sh).log"
    failed=$((failed + 1))
  else
    echo "PASS $s" >> "$out/scripts.txt"
  fi
done
if [ "$ran" -eq 0 ]; then
  echo "::warning::no device script exists in this tree yet (tools/device-tests-bridge.sh, tools/device-tests-lifecycle.sh, tools/device-tests-tls.sh): this run booted an emulator and asserted only that the app installs and stays running"
fi

echo "== the app's files/ after the scripts"
"$adb" shell run-as "$pkg" ls -la files 2>&1 | head -30 || true

echo "== collecting evidence"
"$adb" logcat -d > "$out/logcat.txt" 2>/dev/null || echo "no logcat" > "$out/logcat.txt"
"$adb" exec-out screencap -p > "$out/screenshots/final.png" 2>/dev/null || true
"$adb" pull "/data/data/$pkg/files" "$out/files/" 2>/dev/null || \
  "$adb" exec-out run-as "$pkg" tar -cf - files > "$out/files.tar" 2>/dev/null || \
  echo "could not read /data/data/$pkg/files" > "$out/files/README.txt"
"$adb" shell dumpsys activity activities > "$out/activities.txt" 2>/dev/null || true
"$adb" shell pm list packages 2>/dev/null | grep -F "$pkg" > "$out/installed.txt" || true
ls -la "$out" "$out/screenshots" "$out/files" || true

# THE NUMBERS, IN THE ONE PLACE A LANE WITHOUT A TOKEN CAN READ THEM. Without this line a green device
# run is a verdict and not a measurement, and a lane that reports it as a measurement is reporting
# something it did not see.
#
# THE COUNTS GO IN THE NOTICE WHETHER OR NOT THERE ARE MEASUREMENT LINES, and the pattern now takes
# the assertion summary too. Run 53275860027 at f4186687 was the first main push carrying this notice
# and it printed "this device run printed no measurement lines" and nothing else: device-bridge.yml
# restricts the battery to device-tests-bridge.sh, which closes with "155 assertions, 2 failed, 5
# skipped, 12 unproven, 6 screenshots" - a line that begins with a digit and matched neither an
# uppercase label, a kit_ line nor "== result:". So 155 assertions reached the only channel a lane
# without a token can read as zero. That is the same two-format lesson the summary parser above
# already learned, one grep further along.
if [ -n "$ann_numbers" ]; then
  echo "::notice title=device numbers::frame_gate=${frame_gate_state} ; $(counts_line) ; $(printf '%s' "$ann_numbers" | sed 's/|$//; s/|/ ; /g')"
else
  echo "::notice title=device numbers::frame_gate=${frame_gate_state} ; $(counts_line)"
  echo "::warning::this device run printed no measurement lines (no uppercase label, no kit_ line, no result line, no assertion summary), so the counts in the notice are the whole of what it produced"
fi

# The verdicts above were produced under a condition that makes them unreadable, so the run ends
# here as INVALID rather than as a pass or a product failure. Both facts are in the log: what the
# scripts said, and that nothing in this run can be counted. finish writes the word the gate reads.
finish
