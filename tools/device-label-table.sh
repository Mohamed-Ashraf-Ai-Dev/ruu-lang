#!/bin/bash
# Device diagnostic: the label table the probe app prints, and how long the app took to open.
#
# This is a diagnostic, not a gate, but the app it drives is ours: examples/label-probe, built in
# the same job, drawing fake labels and nothing else. It installs that APK, launches it, waits for
# the first frame, prints every line the program printed with the LABEL tag, and prints the
# cold-start number once. It asserts nothing about layout: the host already measured every label
# against the font, so what is left to see is what the device's own font chain does.
#
# Contract with the CI job (and with anyone running it by hand):
#   - adb is on PATH and already pointed at a booted device (one device, or ANDROID_SERIAL set).
#   - RUU_LABEL_APK names the probe APK to install. If it is unset, the package named by
#     RUU_DEVICE_PACKAGE (or RUU_PACKAGE) is used as already installed.
#   - RUU_LABEL_TAG is the tag the program prints, default LABEL.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in labels/.
#   - RUU_WAIT_S bounds the wait for the first frame, default 60.
#
# How the numbers are taken, so they can be argued with:
#   - The cold start is the platform's own line: "Displayed <pkg>/<activity>: +NsNNNms" is emitted
#     when the first frame is drawn, and "Start proc <pid>:<pkg>" is emitted when the process
#     starts. The number printed is the difference between those two logcat timestamps, not a
#     stopwatch in this script and not a number the app reports about itself.
#   - `am start -W` TotalTime is printed beside it as a second, independent reading of the same
#     interval; the two disagreeing by a lot is itself a finding.
#   - The wall clock from issuing the start to the Displayed line appearing is printed too,
#     because that is the number a person holding the phone experiences.
#   - print() lowers to __android_log_write(4, "ruu", msg), so the program's own lines are in
#     logcat under the ruu tag. A line counts as a LABEL line when the message after the tag
#     begins with the tag word: "I ruu     : LABEL ...".
#
# Exit status: 0 measured and the label lines are in the evidence; 1 the app never drew a first
# frame, or drew one and printed no LABEL lines. The probe is ours, so a missing label table is a
# failure of this run, not a property of somebody else's build: a run that measured nothing must
# not read as a pass.
set -uo pipefail

ADB="${ADB:-adb}"
LABEL_TAG="${RUU_LABEL_TAG:-LABEL}"
WAIT_S="${RUU_WAIT_S:-60}"
APK="${RUU_LABEL_APK:-}"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-}}"
ACTIVITY="${RUU_ACTIVITY:-}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then
  OUT="$RUU_DEVICE_OUT/labels"
elif [ -n "${SHOTS_DIR:-}" ]; then
  OUT="$SHOTS_DIR"
else
  OUT="shots-labels"
fi
mkdir -p "$OUT"
LOG="$OUT/log.txt"
: > "$LOG"
SUMMARY="$OUT/summary.txt"
: > "$SUMMARY"

say() { echo "$*" | tee -a "$LOG"; }
note() { echo "$*" | tee -a "$SUMMARY"; }
die() { say "::error::$*"; exit 1; }

say "== device-label-table: evidence in $OUT"
say "   adb: $("$ADB" version 2>/dev/null | head -1)"
say "   device: $("$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r') (API), $("$ADB" shell getprop ro.product.cpu.abilist 2>/dev/null | tr -d '\r')"

# ---- install, and find out what we just installed without being told ----
if [ -n "$APK" ]; then
  [ -f "$APK" ] || die "RUU_LABEL_APK is set to $APK, which is not a file"
  say "   apk: $APK ($(wc -c < "$APK") bytes)"
  before=$("$ADB" shell pm list packages -3 2>/dev/null | tr -d '\r' | sort)
  if ! "$ADB" install -r -g "$APK" >"$OUT/install.txt" 2>&1; then
    sed -n '1,40p' "$OUT/install.txt" | tee -a "$LOG"
    die "the APK did not install"
  fi
  say "   install: $(tail -1 "$OUT/install.txt")"
  if [ -z "$PKG" ]; then
    after=$("$ADB" shell pm list packages -3 2>/dev/null | tr -d '\r' | sort)
    PKG=$(comm -13 <(printf '%s\n' "$before") <(printf '%s\n' "$after") | sed 's/^package://' | head -1)
    if [ -z "$PKG" ]; then
      die "the install added no new package to the device, so this script cannot tell which package to launch: pass RUU_DEVICE_PACKAGE"
    fi
    say "   package, from the install itself: $PKG"
  fi
fi
[ -n "$PKG" ] || die "no APK and no package: set RUU_LABEL_APK or RUU_DEVICE_PACKAGE"
say "   package: $PKG"

if [ -z "$ACTIVITY" ]; then
  resolved=$("$ADB" shell cmd package resolve-activity --brief "$PKG" 2>/dev/null | tr -d '\r' | tail -1)
  case "$resolved" in
    */*) ACTIVITY="${resolved#*/}" ;;
    *) die "no launcher activity resolved for $PKG (got '$resolved'): pass RUU_ACTIVITY" ;;
  esac
fi
say "   activity: $PKG/$ACTIVITY"

# ---- one cold start, measured from the platform's own lines ----
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" logcat -c >/dev/null 2>&1 || true
say "== launching"
t0=$(date +%s%3N)
"$ADB" shell am start -W -n "$PKG/$ACTIVITY" >"$OUT/start.txt" 2>&1
start_out=$(tr -d '\r' < "$OUT/start.txt")

disp_line=""
i=0
while [ "$i" -lt $((WAIT_S * 2)) ]; do
  disp_line=$("$ADB" logcat -d -v epoch 2>/dev/null | grep -m1 -E "Displayed $PKG/" || true)
  [ -n "$disp_line" ] && break
  i=$((i + 1))
  sleep 0.5
done
t1=$(date +%s%3N)

# The screenshot is taken at the first frame we can see, before anything else touches the device.
"$ADB" exec-out screencap -p > "$OUT/first-frame.png" 2>>"$LOG" || true
"$ADB" logcat -d -v epoch > "$OUT/logcat.txt" 2>>"$LOG" || true
# The cold-start interval is read from this first dump, taken half a second after the first frame.
# Keep it as it is: the second dump below is taken later, and a rotated log must not move the
# numbers this run already measured.
cp "$OUT/logcat.txt" "$OUT/logcat-cold.txt" 2>/dev/null || true

if [ -z "$disp_line" ]; then
  note "RESULT: FAIL, no first frame within ${WAIT_S}s"
  say "FAIL: $PKG never reached a first frame in ${WAIT_S}s, so there is no screen to read"
  say "   am start -W said: $(printf '%s' "$start_out" | tr '\n' ' ')"
  exit 1
fi

# ---- the cold-start number, once ----
proc_ts=$(awk -v p="$PKG" '$0 ~ ("Start proc [0-9]+:" p "/") {print $1; exit}' "$OUT/logcat-cold.txt")
disp_ts=$(awk -v p="$PKG" 'index($0, "Displayed " p "/") {print $1; exit}' "$OUT/logcat-cold.txt")
disp_plus=$(printf '%s' "$disp_line" | sed -E 's/.*Displayed [^ ]+ ?:? ?\+?([0-9]+s)?([0-9]+ms).*/\1\2/')
am_total=$(printf '%s' "$start_out" | awk -F': ' '/^TotalTime:/{print $2; exit}')
am_wait=$(printf '%s' "$start_out" | awk -F': ' '/^WaitTime:/{print $2; exit}')
proc_to_frame=""
if [ -n "$proc_ts" ] && [ -n "$disp_ts" ]; then
  proc_to_frame=$(awk -v a="$proc_ts" -v b="$disp_ts" 'BEGIN { printf "%.0f", (b - a) * 1000 }')
fi
wall_ms=$((t1 - t0))

say "== cold start"
say "   platform Displayed: $(printf '%s' "$disp_line" | sed -E 's/^[0-9.]+ +//')"
note "cold start, process start to first frame: ${proc_to_frame:-not measurable} ms"
note "cold start, am start -W TotalTime: ${am_total:-none} ms (WaitTime ${am_wait:-none} ms)"
note "cold start, wall clock from am start to the Displayed line: ${wall_ms} ms"
note "cold start, platform Displayed figure: ${disp_plus:-unknown}"
say "   process start to first frame: ${proc_to_frame:-not measurable} ms"
say "   am start -W TotalTime: ${am_total:-none} ms, WaitTime: ${am_wait:-none} ms"
say "   wall clock: ${wall_ms} ms"
if [ -z "$proc_to_frame" ]; then
  say "   no Start proc line for $PKG in the log, so the interval is reported from the Displayed line only"
fi

# ---- the row-count sweep and the apps_list timing ----
# The program prints these after the first frame, and the dump above was taken half a second after
# it: run 48005795454 photographed the table and then read a log that did not yet contain the sweep,
# so a 1000-row frame that never reported read exactly like one that had. Wait for the last line the
# sweep prints, bounded, then dump again. A sweep that does not arrive is a failure of this run, not
# a pass with fewer numbers.
SWEEP_WAIT_S="${RUU_SWEEP_WAIT_S:-240}"
j=0
while [ "$j" -lt $((SWEEP_WAIT_S * 2)) ]; do
  if "$ADB" logcat -d -v epoch 2>/dev/null | grep -q "LABEL scale rows=1000"; then break; fi
  j=$((j + 1))
  sleep 0.5
done
"$ADB" logcat -d -v epoch > "$OUT/logcat.txt" 2>>"$LOG" || true
sweep_lines=$(awk -v tag="$LABEL_TAG" '{ i = index($0, " : "); if (i) { rest = substr($0, i + 3); if (index(rest, tag " scale ") == 1) print } }' "$OUT/logcat.txt" | wc -l | tr -d ' ')
apps_lines=$(awk -v tag="$LABEL_TAG" '{ i = index($0, " : "); if (i) { rest = substr($0, i + 3); if (index(rest, tag " apps_list ") == 1) print } }' "$OUT/logcat.txt" | wc -l | tr -d ' ')
say "   row sweep lines: ${sweep_lines:-0} (waited up to ${SWEEP_WAIT_S}s), apps_list lines: ${apps_lines:-0}"
if [ "${sweep_lines:-0}" -lt 2 ]; then
  note "RESULT: FAIL, the row sweep did not report both row counts"
  say "FAIL: expected two '${LABEL_TAG} scale' lines (100 rows and 1000 rows) and got ${sweep_lines:-0}. The frame it measures is the number this run exists for, so a missing one is a failure, not a shorter report."
  exit 1
fi

# ---- the label table ----
awk -v tag="$LABEL_TAG" '{ i = index($0, " : "); if (i) { rest = substr($0, i + 3); if (index(rest, tag) == 1) print } }' \
  "$OUT/logcat.txt" > "$OUT/label-lines.txt" 2>>"$LOG" || true
count=$(wc -l < "$OUT/label-lines.txt" | tr -d ' ')
say "== label lines: $count"
sed -n '1,200p' "$OUT/label-lines.txt" | tee -a "$LOG"

if [ "$count" -eq 0 ]; then
  note "RESULT: FAIL, the probe drew a frame and printed no $LABEL_TAG lines"
  say "FAIL: $PKG drew a first frame but printed no $LABEL_TAG lines, so nothing about labels was measured"
  say "   the ruu tag did print $(grep -c -E ' ruu *:' "$OUT/logcat.txt" 2>/dev/null || echo 0) line(s); see logcat.txt"
  exit 1
fi

# The two sweep numbers and the apps_list timing belong on the run page, not only inside the
# artifact: a number nobody can see without downloading a zip is a number nobody checks.
awk -v tag="$LABEL_TAG" '{ i = index($0, " : "); if (i) { rest = substr($0, i + 3); if (index(rest, tag " scale ") == 1 || index(rest, tag " apps_list ") == 1) print rest } }' \
  "$OUT/logcat.txt" >> "$SUMMARY" 2>>"$LOG" || true
note "RESULT: measured, $count label line(s)"
say "== result: measured, $count label line(s), cold start ${proc_to_frame:-?} ms, evidence in $OUT"
exit 0
