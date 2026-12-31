#!/bin/bash
# Enroll a fingerprint on an emulator from adb alone, so a biometric prompt can be ANSWERED instead
# of merely observed. This is a setup step, not a test: it changes the device and asserts nothing
# about the product.
#
# WHY IT IS NEEDED. An emulator boots with no fingerprint enrolled, so `adb -e emu finger touch 1`
# has nothing to touch: it feeds a sensor that no enrolled print matches. The prompt then answers
# "unavailable", which is a real answer and the one the row reports by default - but it means the
# success path (a key that seals and opens) is never exercised.
#
# WHY IT IS NOT AUTOMATIC. Enrollment is a Settings UI flow. The published recipe for it is a list
# of fixed taps on one image (tap 274 1469, tap 914 1704 on a Google API 28 x86_64 AVD); those
# coordinates move with the image, the density and the API level, so a script that hard-codes them
# is a script that breaks silently on the next image. This one finds its targets by the text in a
# uiautomator dump instead, and names every step it could not find.
#
# WHAT IT CANNOT DO: prove the print was enrolled. Android's own dumpsys does not say so reliably
# across images. The verification is the program's answer afterwards - a prompt that seals means the
# print was there, a prompt that says "unavailable" means it was not - and
# tools/device-tests-biokey.sh reports which of the two happened.
#
# Usage:  bash tools/device-biometric-enroll.sh      (adb already pointed at a booted emulator)
#   RUU_ENROLL_PIN   the lock-screen PIN it sets first (default 1111); a print needs a device
#                    credential on every Android version this project targets
#   RUU_ENROLL_WAIT  seconds to wait for each screen (default 30)
set -uo pipefail

ADB="${ADB:-adb}"
PIN="${RUU_ENROLL_PIN:-1111}"
WAIT="${RUU_ENROLL_WAIT:-30}"
DUMP=/sdcard/ruu-enroll.xml

say() { echo "$*"; }
die() { echo "ENROLL FAILED: $*"; exit 1; }

# The bounds centre of a node whose text or resource id contains $1, or nothing.
# uiautomator writes one line of XML; a node looks like
#   <node ... text="Fingerprint" resource-id="android:id/title" bounds="[48,1408][1032,1560]" ... />
#
# EVERY match is considered, not just the first. On the image used by dispatch 52546704337 the text
# "Fingerprint" appeared first on a line whose node carried no usable bounds - a header or a
# non-clickable label - and taking line 1 reported "on screen but has no bounds" while the tappable
# row was two lines further down. A node with zero-area bounds is the same case and is skipped for
# the same reason: a tap at the centre of a zero-width box lands on nothing.
center_of() {
  local want="$1" xml="$2" line xy
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    xy=$(printf '%s' "$line" | sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p')
    [ -n "$xy" ] || continue
    set -- $xy
    [ "$3" -gt "$1" ] && [ "$4" -gt "$2" ] || continue
    echo "$(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))"
    return 0
  done <<< "$(printf '%s' "$xml" | sed 's/></>\n</g' | grep -F "$want")"
  return 1
}

dump() {
  "$ADB" shell uiautomator dump "$DUMP" >/dev/null 2>&1 || return 1
  "$ADB" shell cat "$DUMP" 2>/dev/null
}

# wait_for <text> <seconds>: the dump once the node is there, or nothing after the wait.
wait_for() {
  local want="$1" limit="$2" waited=0 xml=""
  while [ "$waited" -lt "$limit" ]; do
    xml=$(dump)
    if printf '%s' "$xml" | grep -qF "$want"; then printf '%s' "$xml"; return 0; fi
    sleep 1
    waited=$((waited + 1))
  done
  return 1
}

tap() { # tap <text> <what-it-is>: fail by name when the screen does not offer it
  local xml
  xml=$(wait_for "$1" "$WAIT") || die "no '$1' on screen after ${WAIT}s, so $2 could not be reached: $(dump | head -c 400)"
  local xy
  xy=$(center_of "$1" "$xml") || die "'$1' is on screen but has no bounds, so $2 could not be tapped"
  say "tap $1 at $xy ($2)"
  "$ADB" shell input tap $xy
}

say "== setting the lock-screen PIN, which a fingerprint enrollment requires"
"$ADB" shell locksettings set-pin "$PIN" >/dev/null 2>&1 || die "locksettings set-pin failed: this image may refuse a PIN without a device owner"

# THE CONSOLE FIRST, AND ITS ANSWER REPORTED VERBATIM. `adb emu finger touch` drives the fingerprint
# SENSOR, which is what the enrolment screen is waiting for - it is not a UI gesture and it needs no
# coordinates. Two different failures look similar from a distance and mean opposite things: a
# console that is disabled answers "KO: unknown command", and an image with no sensor answers
# something else about the sensor. Saying which one it was is the whole value of asking here.
say "== emulator console: adb emu finger touch 1"
console_out=$("$ADB" emu finger touch 1 2>&1) || die "the emulator console refused 'finger touch 1' with: ${console_out:-<no output>} - so the sensor cannot be driven on this image, and the enrolled path cannot be measured here"
say "   console answered: ${console_out:-<no output>}"

# NAVIGATION WITHOUT COORDINATES. The enrolment screen is reached by naming the activity, and the
# screen is then CONFIRMED by its text, so no tap has to be aimed. The list is ordered from the
# specific screen to the security dashboard, because an activity that does not exist on an image
# fails to start and the next one is tried - the image is what decides, not a remembered class name.
enrol_screen=""
for component in \
  "com.android.settings/.biometrics.fingerprint.FingerprintEnrollIntroduction" \
  "com.android.settings/.biometrics.fingerprint.FingerprintSettings" \
  "com.android.settings/.Settings\$FingerprintSettingsActivity" \
  "com.android.settings/.Settings\$SecurityDashboardActivity"; do
  say "== am start $component"
  if "$ADB" shell am start -n "$component" >/dev/null 2>&1; then
    sleep 3
    if dump | grep -qiE 'Fingerprint|fingerprint'; then enrol_screen="$component"; say "   reached: $component"; break; fi
  fi
done
if [ -z "$enrol_screen" ]; then
  say "== no fingerprint activity by name; falling back to security settings and the row's text"
  "$ADB" shell am start -a android.settings.SECURITY_SETTINGS >/dev/null 2>&1 || die "the Settings app did not start"
  sleep 2
  tap "Fingerprint" "the fingerprint entry"
  sleep 2
fi
# Some images put a confirmation in front of the enrollment: "Next", "Set up", "Continue", "Add".
for label in "Next" "Set up" "Continue" "Add fingerprint" "Add"; do
  if dump | grep -qF "$label"; then tap "$label" "the confirmation screen"; sleep 2; break; fi
done
# The device credential, when the flow asks for it.
if dump | grep -qiE 'text="(PIN|password|pattern)"'; then
  say "== entering the PIN at the credential prompt"
  "$ADB" shell input text "$PIN"
  "$ADB" shell input keyevent 66
  sleep 3
fi

# THE SENSOR TOUCHES. The enrolment screen asks for a touch, then for the same print again, then for
# a last one to finish; six is the count Android's own instrumentation uses, with a pause between so
# the screen can move on between touches.
say "== touching the sensor until the flow says it is done"
done_seen=0
i=0
while [ "$i" -lt 8 ]; do
  touch_out=$("$ADB" emu finger touch 1 2>&1) || die "the emulator console refused 'finger touch 1' mid-enrolment with: ${touch_out:-<no output>}"
  sleep 2
  xml=$(dump)
  if printf '%s' "$xml" | grep -qE 'Fingerprint (added|registered)|text="Done"'; then done_seen=1; break; fi
  i=$((i + 1))
done
[ "$done_seen" -eq 1 ] || die "eight touches did not finish the enrollment: the flow on this image asks for something this script does not do ($(dump | head -c 400))"
for label in "Done" "OK"; do
  if dump | grep -qF "\"$label\""; then "$ADB" shell input tap $(center_of "$label" "$(dump)") || true; break; fi
done

say "ENROLL: the flow was driven to its end. This script cannot prove the print was stored - the"
say "ENROLL: program's answer is the proof: a prompt that seals means it was, 'unavailable' means it was not."
exit 0
