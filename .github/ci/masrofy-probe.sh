#!/bin/bash
# The device copy of the row composite, as its own step.
#
# shadowprobe.ruu proves the run logic and the HOST shim's blend_rect. The Android env is a separate C
# body for the same function, so it gets the same comparison on the device. It is a step of its own and
# not a case at the end of the screen walk, because the walk's resize cases are flaky on this emulator
# and a flake in front of it meant the device proof never ran: two dispatches, zero probe lines.
#
# The result says what it is: one of 54 functions that exist twice, so a green here proves blend_rect on
# Android and NOT that the device env matches the shim.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"
SHOTS=${SHOTS:-shots}
PROBE_APK=${PROBE_APK:-}
mkdir -p "$SHOTS"
fail() { echo "::error::$1"; exit 1; }
[ -n "$PROBE_APK" ] || fail "no probe APK was built, so nothing was run on the device"
[ -f "$PROBE_APK" ] || fail "the probe APK is not at $PROBE_APK"

PROBE_PKG=com.moashraf.masrofy.probe
adbt install -r "$PROBE_APK" > "$SHOTS/probe-install.txt" 2>&1 \
  || { cat "$SHOTS/probe-install.txt"; fail "the shadow probe APK did not install"; }
pmark=$(adbt logcat -d 2>/dev/null | wc -l | tr -d ' \r')
adbt shell am force-stop "$PROBE_PKG" >/dev/null 2>&1 || true
adbt shell am start -n "$PROBE_PKG/dev.ruu.app0.MainActivity" > "$SHOTS/probe-start.txt" 2>&1 \
  || { cat "$SHOTS/probe-start.txt"; fail "the shadow probe did not start"; }
pi=0
while [ "$pi" -lt 90 ]; do
  adbt logcat -d 2>/dev/null | tail -n +"$((pmark + 1))" | grep -q 'shadowprobe summary' && break
  pi=$((pi+1)); sleep 1
done
# shadowprobe and scaleprobe both, because the probe prints its size measurement under its own prefix and a
# filter that keeps only one of them silently drops half of what the probe measured.
adbt logcat -d 2>/dev/null | tail -n +"$((pmark + 1))" | tr -d '\r' | grep -E 'shadowprobe|scaleprobe' \
  | sed -E 's/.*(shadowprobe|scaleprobe) /\1 /' > "$SHOTS/probe.txt" || true
adbt shell am force-stop "$PROBE_PKG" >/dev/null 2>&1 || true
adbt uninstall "$PROBE_PKG" > "$SHOTS/probe-uninstall.txt" 2>&1 || true
# The artifact has to say which trees it came from, because in this job there are two: the harness is the
# dispatch ref and the source is build_ref. A probe figure labelled with one of them is as unlabelled as a
# number with no tree at all.
src=$(git rev-parse HEAD 2>/dev/null || echo unknown)
harness=${GITHUB_SHA:-unknown}
{ echo "# probe harness=$harness source=$src probe_apk=$(sha256sum "$PROBE_APK" 2>/dev/null | cut -d' ' -f1) tool=sha256sum run=${GITHUB_RUN_ID:-local}"; cat "$SHOTS/probe.txt"; } > "$SHOTS/probe.txt.hdr" && mv "$SHOTS/probe.txt.hdr" "$SHOTS/probe.txt"
cat "$SHOTS/probe.txt"
grep -q 'shadowprobe summary fixtures=[0-9]* controls=1 mismatch=0' "$SHOTS/probe.txt" \
  || fail "the device row composite does not land the cell composite's pixels, or the probe printed no summary"
grep -qE 'shadowprobe summary fixtures=[0-9]* controls=1 mismatch=0 control_diff=[1-9]' "$SHOTS/probe.txt" \
  || fail "the device probe's control reported no difference, so a green on the device means nothing was compared"
# A capture that greps for one prefix decides what the evidence is, and it decided wrong once: the probe
# measured the size question and the artifact kept only the shadow lines, so the run looked like it had never
# measured. When the probe in this tree prints a size measurement, its lines have to be in the capture, and a
# missing one fails here instead of leaving a clean artifact with nothing in it.
# Asserts a shape shadowprobe does not print yet: it fires when the probe in this tree starts
# printing scaleprobe lines, and until then it checks nothing. Left in on purpose, and labelled so
# that nobody reads it as coverage today.
if grep -q 'scaleprobe ' examples/masrofy/shadowprobe.ruu 2>/dev/null; then
  grep -q '^scaleprobe full ' "$SHOTS/probe.txt" || fail "the probe prints a size measurement and the capture has no scaleprobe full line"
  grep -q '^scaleprobe half ' "$SHOTS/probe.txt" || fail "the probe prints a size measurement and the capture has no scaleprobe half line"
  grep -q '^scaleprobe ratio ' "$SHOTS/probe.txt" || fail "the capture has no scaleprobe ratio line, so the two sizes were not compared"
fi
awk '/^shadowprobe / && !/summary/ && !/control/ {
    for (i = 1; i <= NF; i++) { split($i, kv, "="); v[kv[1]] = kv[2] }
    if (v["rect_cell"] != 0) { print "the cell path made " v["rect_cell"] " rect calls on " $2; bad = 1 }
    if (v["rect_row"] * v["scale"] >= v["span_cell"]) { print "the row path made " v["rect_row"] * v["scale"] " crossings where the cell path made " v["span_cell"] " on " $2; bad = 1 }
    n++
  } END { if (n == 0) { print "no per-case probe lines on the device"; bad = 1 } exit bad }' "$SHOTS/probe.txt" \
  || fail "the device probe's call counts do not show the row path doing less work than the cell path"
echo "PASS device shadow probe: the row composite lands the cell composite's pixels byte for byte on the device, and it proves blend_rect only - one of the 54 functions that exist twice, not the device env"
