#!/bin/bash
# Proves one already-built APK on an emulator: it installs, it launches, it finishes its scan, and
# the rows it drew carry different icons for different packages.
#
# This is the cheap mode of the device run. tools/ci-device-run.sh installs an APK and then builds
# and runs all six device scripts, which is the right shape for the release line and the wrong shape
# for an app that is built often: twenty-five minutes, and most of the verdict is about this tree
# rather than about the APK under test. This script does the three things that can only be settled
# on a device, and nothing else.
#
# Contract, and it writes the same four-state verdict the device gate already reads:
#   APK        the APK to install                                    (required)
#   PKG        its package name                                      (required)
#   OUT        evidence directory                                    (default ./device-evidence)
#   ADB        adb to use                                            (default "adb")
#   WAIT_S     how long the scan may take before it is called stuck   (default 120)
#   MIN_ROWS   rows that must carry a package name before comparing   (default 3)
#   SCAN_HINT  text that appears in the UI while it is still scanning (default "scan")
#
# Verdicts: GREEN measured and passed; RED measured and the product failed; INVALID the device
# refused to be measured (no launcher, no adb, a modal in the way) so no claim is made;
# PRECONDITION our own wiring was wrong and nothing was measured. Only GREEN and INVALID may let
# anything through, and they are never the same thing.
set -uo pipefail

apk="${APK:-${DEVICE_APK:-}}"
pkg="${PKG:-${DEVICE_PKG:-}}"
out="${OUT:-$PWD/device-evidence}"
adb="${ADB:-adb}"
wait_s="${WAIT_S:-120}"
min_rows="${MIN_ROWS:-3}"
verdict_fallback="${RUNNER_TEMP:-/tmp}/device-verdict.txt"

mkdir -p "$out"
write_verdict() { # write_verdict <STATE> <reason>
  local state="$1"; shift
  if printf '%s %s\n' "$state" "$*" > "$out/verdict.txt" 2>/dev/null; then
    echo "$state $*" > "$verdict_fallback" 2>/dev/null || true
  else
    printf '%s %s\n' "$state" "$*" > "$verdict_fallback"
  fi
  echo "VERDICT: $state ($*)"
}
die() { local state="$1"; local reason="$2"; local code="$3"; write_verdict "$state" "$reason"; exit "$code"; }

if [ -z "$apk" ] || [ -z "$pkg" ]; then
  die PRECONDITION "APK and PKG must both be set, and one of them was not: nothing was measured" 3
fi
if [ ! -f "$apk" ]; then
  die PRECONDITION "the APK $apk does not exist: nothing was measured" 3
fi
if ! command -v "$adb" >/dev/null 2>&1; then
  die INVALID "there is no adb at '$adb', so no device could be reached and nothing was measured" 2
fi
if ! "$adb" wait-for-device shell true >/dev/null 2>&1; then
  die INVALID "no device answered adb within the boot window, so nothing was measured" 2
fi

echo "== the device"
"$adb" shell getprop ro.build.version.release 2>/dev/null | sed 's/^/android /'
"$adb" shell wm size 2>/dev/null | head -1
echo "== installing $apk ($(stat -c %s "$apk" 2>/dev/null || echo '?') bytes)"
if ! "$adb" install -r "$apk" > "$out/install.log" 2>&1; then
  tail -5 "$out/install.log"
  die RED "adb install failed for $apk (log in install.log): the APK could not be put on the device" 1
fi
tail -2 "$out/install.log"

# A modal that is not our app is already the answer to "did it launch": it means something else has
# the screen and every later assertion would be about that something else.
"$adb" shell settings put global hide_error_dialogs 1 >/dev/null 2>&1 || true

echo "== launching $pkg"
"$adb" logcat -c >/dev/null 2>&1 || true
"$adb" shell monkey -p "$pkg" -c android.intent.category.LAUNCHER 1 > "$out/launch.log" 2>&1 || true
if grep -qi 'No activities found' "$out/launch.log"; then
  die RED "$pkg declares no launcher activity, so there is nothing to launch (launch.log)" 1
fi

# The scan is the app's own work: poll until the dump shows MIN_ROWS package-shaped rows, so a slow
# emulator gets its time and a stuck one is called stuck rather than compared against an empty list.
echo "== waiting up to ${wait_s}s for the scan to produce $min_rows rows"
rows=0
i=0
while [ "$i" -lt "$wait_s" ]; do
  "$adb" shell uiautomator dump /sdcard/ui-wait.xml >/dev/null 2>&1 || true
  "$adb" pull /sdcard/ui-wait.xml "$out/ui-wait.xml" >/dev/null 2>&1 || true
  if [ -f "$out/ui-wait.xml" ]; then
    rows=$(grep -o 'text="[a-zA-Z][a-zA-Z0-9_]*\(\.[a-zA-Z0-9_]\+\)\+"' "$out/ui-wait.xml" 2>/dev/null | sort -u | wc -l)
  fi
  if [ "${rows:-0}" -ge "$min_rows" ]; then break; fi
  i=$((i + 1))
  sleep 1
done
echo "   rows with a package-shaped name after ${i}s: ${rows:-0}"

echo "== logcat: a fatal exception from the app is the app failing, not the emulator"
"$adb" logcat -d > "$out/logcat.txt" 2>/dev/null || true
grep -n 'FATAL EXCEPTION' "$out/logcat.txt" | head -5 || true
if grep -A3 'FATAL EXCEPTION' "$out/logcat.txt" | grep -qF "$pkg"; then
  die RED "the app threw a FATAL EXCEPTION while launching or scanning (see logcat.txt): this is a crash, not a slow scan" 1
fi

if [ "${rows:-0}" -lt "$min_rows" ]; then
  "$adb" exec-out screencap -p > "$out/screen-stuck.png" 2>/dev/null || true
  die RED "after ${wait_s}s the list held ${rows:-0} rows carrying a package name and $min_rows were needed: either the scan never finished or it produced an empty list (screen-stuck.png, ui-wait.xml, logcat.txt)" 1
fi

echo "== the screenshot and the dump the tiles are read from"
"$adb" shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
"$adb" pull /sdcard/ui.xml "$out/ui.xml" >/dev/null 2>&1 || true
"$adb" exec-out screencap -p > "$out/screen.png" 2>/dev/null || true
if [ ! -s "$out/ui.xml" ] || [ ! -s "$out/screen.png" ]; then
  die RED "the dump or the screenshot came back empty (ui.xml $(stat -c %s "$out/ui.xml" 2>/dev/null || echo 0) B, screen.png $(stat -c %s "$out/screen.png" 2>/dev/null || echo 0) B), so the tiles could not be read" 1
fi
echo "   ui.xml $(stat -c %s "$out/ui.xml") B, screen.png $(stat -c %s "$out/screen.png") B"

echo "== the icon tiles, compared with each other"
node "$(dirname "$0")/device-probe-icon-rows.mjs" --dump "$out/ui.xml" --png "$out/screen.png" --out "$out" --min-rows "$min_rows" | tee "$out/icon-rows.txt"
rc=${PIPESTATUS[0]}
if [ "$rc" -ne 0 ]; then
  die RED "the icon comparison failed or found two different packages drawn with the same icon (icon-rows.txt, screen.png, and the tile-*.png crops in the evidence)" 1
fi
die GREEN "installed and launched with no FATAL EXCEPTION, the scan produced ${rows} rows with real package names, and every icon tile compared differed across different packages" 0
