#!/bin/bash
# System font access, on a device or an emulator.
#
# The CJK fallback plan reads the device's own font files out of /system/fonts instead of bundling
# a 18.7 MB collection. That rests on one claim: an app uid may stat and read those files. The
# sepolicy says it may (private/app.te: `allow appdomain system_file:dir r_dir_perms`) and the NDK
# font.h exposes the same files, but a doc is not a device, and a wrong answer here is the whole
# design. So this script runs tests/fontprobe/probe.ruu on a real Android runtime: the program
# stats /system/fonts/NotoSansCJK-Regular.ttc and a plain .ttf, reads their first four bytes and
# lists the directory. It exits non-zero unless the PASS line is printed.
#
# It never reads /system/etc/font_fallback.xml: app.te carries a neverallow for that label, so it
# is denied to apps by policy and the design must not depend on it.
#
# Self-contained on purpose: tools/emu.sh calls it (fontprobe_stage) and .github/ci/emu.sh can call
# it with one line, so there is exactly one implementation of the check. Needs adb on PATH (or
# ANDROID_HOME/ANDROID_SDK_ROOT), and node plus the repo root when the APK has to be built.
#
# Everything it proves is emulator-confirmed or device-confirmed depending on where it ran; say
# which. It cannot prove anything about a phone it did not run on.
set -uo pipefail

SHOTS=${SHOTS:-shots}
mkdir -p "$SHOTS"
PKG=dev.ruu.fontprobe

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
export PATH="${ANDROID_HOME:-/usr/local/lib/android/sdk}/platform-tools:$PATH"

hash_file() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }

apk=$(ls out/*fontprobe*.apk 2>/dev/null | head -1)
if [ -z "$apk" ] && command -v node >/dev/null 2>&1; then
  echo "answer: the 'fontprobe:' line says whether /system fonts are reachable; the logcat and file dump at the end are evidence" | tee -a "$SHOTS/taps.txt"
echo "== build the font probe" | tee -a "$SHOTS/taps.txt"
  node bin/ruu.js build android tests/fontprobe/probe.ruu --package="$PKG" \
    --name="Ruu Font Probe" --version-code=1 --out=out >>"$SHOTS/fontprobe-build.txt" 2>&1 || true
  apk=$(ls out/*fontprobe*.apk 2>/dev/null | head -1)
fi
if [ -z "$apk" ]; then
  echo "::error::no font probe APK in out/ and it could not be built: system font access is UNPROVEN" | tee -a "$SHOTS/taps.txt"
  exit 1
fi

echo "== install $apk" | tee -a "$SHOTS/install.txt"
adb uninstall "$PKG" >/dev/null 2>&1 || true
out=$(adb install -r -t "$apk" 2>&1)
echo "$out" | tee -a "$SHOTS/install.txt"
case "$out" in
  *Success*) ;;
  *) echo "::error::install of $apk failed: $out" | tee -a "$SHOTS/taps.txt"; exit 1 ;;
esac
# Identity of what actually landed: a stale APK would answer a question nobody asked.
hash_file "$apk" | tee -a "$SHOTS/install.txt"
adb shell dumpsys package "$PKG" 2>/dev/null | grep -E "versionCode|versionName|lastUpdateTime" | head -3 | tee -a "$SHOTS/install.txt"

# Autorun: the wrapper starts the program straight away instead of stopping at the launcher menu.
# Both paths are set (intent extra and files/autorun.txt) for the same reason tools/emu.sh does it:
# one of them has failed silently before.
adb logcat -c >/dev/null 2>&1 || true
adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
sleep 1
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
sleep 1
adb shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  echo "::warning::could not write files/autorun.txt for $PKG (not debuggable?)" | tee -a "$SHOTS/taps.txt"
adb shell am start -n "$PKG/dev.ruu.app0.MainActivity" --es ruu_mode program 2>&1 | tee -a "$SHOTS/launch.txt"

# The pattern accepts PASS or FAIL so a refusal reports its reason instead of timing out. The
# assertion below is on PASS alone: a FAIL line is never read as success.
seen=""
i=0
while [ "$i" -lt 90 ]; do
  seen=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'fontprobe ' | tail -30)
  # THE HERE-STRING SHAPE THE SITE BELOW ALREADY USES. `printf ... | grep -q` under pipefail is the
  # defect this row was opened for: grep exits at its first match, the writer takes SIGPIPE, pipefail
  # reports the pipeline failed, and a string that IS there reads as missing. Measured on this site:
  # 1 failure in 200 iterations against a 2,817-byte `seen` with the match on its first line, 0 in
  # 200 with the match last, and 0 in 200 in the here-string shape either way. The cost here is a
  # missed break, not a wrong verdict - the loop simply polls again - but it is the same class as the
  # arabic reader's 141, and the fix is the one the file already uses eight lines down.
  if grep -qE 'fontprobe (PASS|FAIL)' <<<"$seen"; then break; fi
  _pf=$(adb shell "run-as $PKG sh -c 'cat files/crashlog.txt'" 2>/dev/null  || true)
  if grep -qE 'fontprobe (PASS|FAIL)' <<<"$_pf"; then
    seen=$(adb shell "run-as $PKG sh -c 'cat files/crashlog.txt'" 2>/dev/null | grep -F 'fontprobe ')
    break
  fi
  sleep 2
  i=$((i + 2))
done

{
  echo "== fontprobe payload"
  printf '%s\n' "$seen"
} | tee -a "$SHOTS/taps.txt"

_pf=$(printf '%s\n' "$seen"  || true)
if grep -qE 'fontprobe PASS ttc=' <<<"$_pf"; then
  echo "fontprobe: /system/fonts is readable by the app uid on this runtime" | tee -a "$SHOTS/taps.txt"
  adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
  exit 0
fi

_pf=$(printf '%s\n' "$seen"  || true)
if grep -q 'fontprobe FAIL' <<<"$_pf"; then
  echo "::error::fontprobe reported FAIL, so the /system font fallback has no foundation here" | tee -a "$SHOTS/taps.txt"
else
  echo "::error::fontprobe never reported: system font access is UNPROVEN" | tee -a "$SHOTS/taps.txt"
fi
{
  echo "== fontprobe failure state"
  adb shell dumpsys package "$PKG" 2>/dev/null | grep -E "versionName|versionCode" | head -2
  echo "== logcat (ruu)"
  adb logcat -d -s ruu:I 2>/dev/null | tail -40
  echo "== files"
  adb shell "run-as $PKG sh -c 'ls -l files; for f in files/*; do echo \"== \$f\"; cat \"\$f\"; echo; done'" 2>&1
} > "$SHOTS/fontprobe-fail.txt" 2>&1 || true
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
exit 1
