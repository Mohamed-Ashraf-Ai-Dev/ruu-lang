#!/bin/bash
# The screen's own work, split by switching its drawing off piece by piece - on the device.
#
# The switch-off probe already divides the frame into four classes and a remainder; this runs the finer split
# inside that remainder, one gate at a time, and it measures the clear TWO ways: as the class split reports it
# (mask 31 against 15, with the screen still drawing over whatever the previous frame left) and alone (mask 47
# against 63, with the screen switched off). On the host those two disagree by more than the clear itself - the
# class split's clear row reads NEGATIVE - because with the clear off every blended primitive downstream draws
# over the previous frame instead. If the device agrees, the class split's clear row is not a measurement of
# the clear and no delta built on it can be read.
set -uo pipefail
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
ANDROID_HOME="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
. "$(dirname "${BASH_SOURCE[0]}")/adb-cap.sh"
SHOTS=${SHOTS:-shots}
APK=${STRSPLIT_APK:-}
PKG=${STRSPLIT_PKG:-com.moashraf.masrofy.strsplit}
mkdir -p "$SHOTS"
fail() { echo "::error::$1"; printf '::error::%s\n' "$1" >&2; exit 1; }

[ -f "$APK" ] || fail "the split APK is not set or does not exist: '$APK'"
sha256sum "$APK"

bash .github/ci/emu-boot.sh
adbt install -r "$APK" > "$SHOTS/strsplit-install.txt" 2>&1 || { cat "$SHOTS/strsplit-install.txt"; fail "the split APK did not install"; }
adbt shell am force-stop "$PKG" >/dev/null 2>&1 || true
adbt shell am start -n "$PKG/dev.ruu.app0.MainActivity" > "$SHOTS/strsplit-start.txt" 2>&1 || { cat "$SHOTS/strsplit-start.txt"; fail "the split APK did not start"; }

deadline=$(( $(date +%s) + 900 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  if adbt logcat -d 2>/dev/null | grep -aq 'strsplit done'; then break; fi
  sleep 5
done
adbt logcat -d > "$SHOTS/strsplit-log.txt" 2>&1 || true
grep -aq 'strsplit done' "$SHOTS/strsplit-log.txt" \
  || { tail -n 30 "$SHOTS/strsplit-log.txt"; fail "the split never printed its done line within 900s, so this run has no figures"; }

grep -a 'strsplit ' "$SHOTS/strsplit-log.txt" | sed 's/.*\(strsplit \)/\1/' | tee "$SHOTS/strsplit-lines.txt"

in_frame=$(grep -a 'strsplit clear_in_frame' "$SHOTS/strsplit-lines.txt" | sed 's/.*delta_us \([-0-9]*\).*/\1/')
alone=$(grep -a 'strsplit clear_alone' "$SHOTS/strsplit-lines.txt" | sed 's/.*delta_us \([-0-9]*\).*/\1/')
[ -n "$in_frame" ] && [ -n "$alone" ] || fail "the two clear figures are not both in the log, so the comparison this step exists for cannot be made"
if [ "$in_frame" -le 0 ]; then
  echo "::error::the class split's clear row reads ${in_frame} us a frame on the device - zero or negative - while the clear drawn alone costs ${alone} us. Turning the clear off makes the frame no slower, which means that row is absorbing the cost of every blended primitive that now draws over the previous frame. No class delta built on that row can be read as the cost of a class."
  exit 1
fi
echo "PASS strsplit: the clear drawn alone costs ${alone} us a frame and the class split reports ${in_frame} us, so the clear row is measuring the clear on this device"
