#!/usr/bin/env bash
# Install the messenger APK on the emulator, prove it came UP, then hand it to its own device script.
#
# AN INSTALL IS NOT A LAUNCH. A package that installs and then cannot start is the failure this file
# exists to name, and the device lane has met it before: a run where every install said Success and
# nothing was ever on screen. So this wrapper does the three things the workflow cannot see from a
# step's exit code - it installs, it waits for a process, and after the app's own script has run it
# checks the process is still there. If the app launches and then dies, that is said in those words
# rather than reported as a passing script.
#
# The package name is not written here. The build step reads it from the APK's manifest and passes it
# in, so a rename cannot leave this file installing one app and asserting about another.
set -u
APK="${APK_PATH:?APK_PATH is not set: this wrapper installs the APK the build step produced}"
PKG="${MSGPKG:?MSGPKG is not set: this wrapper needs the package name read from the APK manifest}"
OUT="${OUT:-/tmp/msgapp-device}"
SERIAL="${1:-}"
ADB="adb${SERIAL:+ -s $SERIAL}"
mkdir -p "$OUT"

# A FOURTH NAMED FAILURE, and the one that makes this branch safe to land on its own: the default
# input is the example that arrives in the landing after this one, so between the two a dispatch
# names a directory with no project in it. That is a state with a true sentence and the path in it,
# not an error somebody has to decode - the same standard as the three below.
EXAMPLE="${EXAMPLE:-examples/msgapp}"
if [ ! -f "${EXAMPLE%/}/ruu.json" ]; then
  echo "FAIL no ruu.json at the given input path: ${EXAMPLE%/} has no ruu.json, so there is no project for the device run to install"
  exit 1
fi

alive() { [ -n "$($ADB shell pidof "$PKG" 2>/dev/null | tr -d '\r')" ]; }
tail_logcat() { $ADB logcat -d -t 400 2>/dev/null | tail -60; }

if ! $ADB install -r "$APK" > "$OUT/install.log" 2>&1; then
  tail -20 "$OUT/install.log"
  echo "FAIL the APK did not install: $(basename "$APK") as package $PKG"
  exit 1
fi
echo "installed $(basename "$APK") as package $PKG"

$ADB logcat -c >/dev/null 2>&1
$ADB shell am start -n "$PKG/.MainActivity" > "$OUT/launch.log" 2>&1 || true
up=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1
  if alive; then up=yes; break; fi
done
if [ -z "$up" ]; then
  echo "FAIL the APK installed but the app did not come up: package $PKG has no process ten seconds after launch"
  echo "== am start said:"; cat "$OUT/launch.log" 2>/dev/null
  echo "== logcat, last 60 lines:"; tail_logcat
  exit 1
fi
echo "launched: package $PKG is running, pid $($ADB shell pidof "$PKG" | tr -d '\r')"

bash tools/device-tests-msgapp.sh "$SERIAL"
rc=$?
if alive; then
  echo "the app is still running after the device script"
else
  echo "FAIL the app launched and then died: package $PKG has no process after the device script"
  echo "== logcat, last 60 lines:"; tail_logcat
  exit 1
fi
exit $rc
