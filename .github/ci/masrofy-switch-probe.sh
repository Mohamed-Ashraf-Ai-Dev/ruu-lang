#!/bin/bash
# The frame split in milliseconds from the class switch-off profiler, on the device.
#
# WHAT IT MEASURES: the same frame with one drawing class switched off at a time. Each class's cost is
# the difference between two absolutes measured in this app on this device - the frame with the class
# and the frame without it - so nothing is transferred from another program and nothing is scaled. What
# the four deltas do not account for is printed as a remainder with no class attached.
#
# WHY THE APK COMES FROM ANOTHER TREE: the switch is compiled out of a shipped build. examples/masrofy/
# ui.ruu carries `const PROF: bool = false`, and with it false ui::pf_set is a no-op, so a probe built
# from this tree would print a split while measuring nothing - its own comment says so. The flip
# therefore happens in a copy of the tree outside the workspace, built by its own step, and this step
# only runs the APK that step produced.
#
# WHAT IT REFUSES: a mask with no per-frame figure, a printed delta that is not the difference of its
# own two absolutes, a class the screen never draws whose delta is larger than the noise, and four
# deltas that add to more than the all-off cost. switch-split.py owns those checks and fails loudly.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"
SHOTS=${SHOTS:-shots}
SWITCH_APK=${SWITCH_APK:-}
mkdir -p "$SHOTS"
fail() { echo "::error::$1"; exit 1; }
[ -n "$SWITCH_APK" ] || fail "no switch-off probe APK was built, so no class split was measured"
[ -f "$SWITCH_APK" ] || fail "the switch-off probe APK is not at $SWITCH_APK"
# sha256sum, not shasum: shasum with no argument is SHA-1, and this value is labelled apk_sha256
# everywhere it is printed. A 40-hex value under a 64-hex label is a number a reader cannot check.
apk_sha=$(sha256sum "$SWITCH_APK" | cut -d' ' -f1)

PKG=com.moashraf.masrofy.switchprobe
adbt install -r "$SWITCH_APK" > "$SHOTS/switch-install.txt" 2>&1 \
  || { cat "$SHOTS/switch-install.txt"; fail "the switch-off probe APK did not install"; }
mark=$(adbt logcat -d 2>/dev/null | wc -l | tr -d ' \r')
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
adbt shell am start -n "$PKG/dev.ruu.app0.MainActivity" > "$SHOTS/switch-start.txt" 2>&1 \
  || { cat "$SHOTS/switch-start.txt"; fail "the switch-off probe did not start"; }
i=0
# Six masks at a two-second floor each is about fifteen seconds of measuring; the wait is for a slow
# emulator, not for the work, and a run that never prints done is a run with no split in it.
while [ "$i" -lt 300 ]; do
  adbt logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | grep -q 'switchprobe done' && break
  i=$((i+1)); sleep 1
done
adbt logcat -d 2>/dev/null | tail -n +"$((mark + 1))" | tr -d '\r' \
  | grep -o 'switchprobe .*' > "$SHOTS/switch-probe.txt" || true
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
adbt shell uninstall "$PKG" > "$SHOTS/switch-uninstall.txt" 2>&1 || true
# The artifact says which tree and which APK the numbers came from: a probe figure labelled with one
# of the two trees in this job is as unlabelled as a number with no tree at all.
src=$(git rev-parse HEAD 2>/dev/null || echo unknown)
{ echo "# switch harness=${GITHUB_SHA:-unknown} source=$src apk_sha256=$apk_sha tool=sha256sum run=${GITHUB_RUN_ID:-local}"; cat "$SHOTS/switch-probe.txt"; } > "$SHOTS/switch-probe.txt.hdr" && mv "$SHOTS/switch-probe.txt.hdr" "$SHOTS/switch-probe.txt"
cat "$SHOTS/switch-probe.txt"
grep -q 'switchprobe done' "$SHOTS/switch-probe.txt" \
  || fail "the switch-off probe never printed done, so no mask was measured and there is no split"
python3 .github/ci/switch-split.py "$SHOTS/switch-probe.txt" switchprobe \
  || fail "the class split could not be computed from the probe's own lines (APK sha256 $apk_sha)"
echo "PASS device class split: the frame is divided into four measured class deltas and a remainder with no class attached, from APK sha256 $apk_sha on source $src"
