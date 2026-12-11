#!/bin/bash
# The drawing classes' rates, measured on the device, and the paint split built from them.
#
# The app's frame line counts what each class asked for and how long the paint took; it does not divide
# the paint between the classes. This step runs the rate probe (its own app, its own package, so it can
# never install over the app), keeps its measurements, and hands them with the app's own frame lines to
# paint-split.py, which fits a line per class and prints the sum against the measured paint with the
# residual named.
#
# The two APKs and the two trees are all named in the artifact header, because in this job the harness is
# the dispatch ref and the app is build_ref: a probe figure labelled with one of them is unlabelled.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"
SHOTS=${SHOTS:-shots}
RATE_APK=${RATE_APK:-}
mkdir -p "$SHOTS"
fail() { echo "::error::$1"; exit 1; }
# The parser has to be shown refusing rates and frames that cannot answer the question, before its
# division is quoted: the same rule the surface-change summary is held to.
bash tests/paint-split.sh .github/ci/paint-split.py \
  || fail "the paint split accepts rates or frames it should refuse, so its division means nothing"
[ -n "$RATE_APK" ] || fail "no rate probe APK was built, so no class rate was measured"
[ -f "$RATE_APK" ] || fail "the rate probe APK is not at $RATE_APK"

RATE_PKG=com.moashraf.masrofy.rateprobe
adbt install -r "$RATE_APK" > "$SHOTS/rate-install.txt" 2>&1 \
  || { cat "$SHOTS/rate-install.txt"; fail "the rate probe APK did not install"; }
mark=$(adbt logcat -d 2>/dev/null | wc -l | tr -d ' \r')
adbt shell am force-stop "$RATE_PKG" >/dev/null 2>&1 || true
adbt shell am start -n "$RATE_PKG/dev.ruu.app0.MainActivity" > "$SHOTS/rate-start.txt" 2>&1 \
  || { cat "$SHOTS/rate-start.txt"; fail "the rate probe did not start"; }
# Every measurement runs for a 400 ms floor and there are eight of them, so the run is a few seconds of
# work; the wait is generous because a cold install is what it is actually waiting for.
i=0
while [ "$i" -lt 180 ]; do
  adbt logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | grep -q 'rateprobe summary' && break
  i=$((i+1)); sleep 1
done
adbt logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | tr -d '\r' | grep -E 'rateprobe' \
  | sed -E 's/.*(rateprobe) /\1 /' > "$SHOTS/rate-probe.txt" || true
adbt shell am force-stop "$RATE_PKG" >/dev/null 2>&1 || true
adbt uninstall "$RATE_PKG" > "$SHOTS/rate-uninstall.txt" 2>&1 || true
src=$(git rev-parse HEAD 2>/dev/null || echo unknown)
harness=${GITHUB_SHA:-unknown}
{ echo "# rate harness=$harness source=$src rate_apk=$(sha256sum "$RATE_APK" 2>/dev/null | cut -d' ' -f1) tool=sha256sum run=${GITHUB_RUN_ID:-local}"; cat "$SHOTS/rate-probe.txt"; } > "$SHOTS/rate-probe.txt.hdr" && mv "$SHOTS/rate-probe.txt.hdr" "$SHOTS/rate-probe.txt"
cat "$SHOTS/rate-probe.txt"
grep -q 'rateprobe summary measurements=8 expected=8' "$SHOTS/rate-probe.txt" \
  || fail "the rate probe printed no complete summary, so a class was not measured"

# The resize is the change the paint split is for: 524 ms of paint on one APK and 499 on another, the
# reproducible half of the cost he feels. Its log is the one the drive wrote for that change.
APP_LOG="$SHOTS/regen-different_size__display_720x1600_.log"
[ -f "$APP_LOG" ] || fail "the drive wrote no log for the different-size change, so there is no paint to divide"
echo "PASS device rate probe: eight class measurements, floor 400 ms each"
python3 .github/ci/paint-split.py --app-log "$APP_LOG" --probe "$SHOTS/rate-probe.txt" --label "different size"
