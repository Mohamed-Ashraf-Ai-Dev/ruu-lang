#!/bin/bash
# fs::is_file on a real Android runtime, on a device or an emulator.
#
# fontprobe (tools/fontprobe-run.sh) reported /system/fonts/Roboto-Regular.ttf as
# exists=true is_file=false size=305608. A regular file answering is_file false is the runtime
# giving a wrong answer about the file system, and that reaches every program that touches a file,
# not only fonts. One line is not proof, so tests/filestat/probe.ruu asks four questions with known
# answers - a file it creates itself, a system file, a path that does not exist, a directory - and
# this script fails the run unless every one of them comes back right.
#
# It cannot answer the question on the host: a host build reaches fs:: outside its root and gets
# fs::outside_root for /system, which is why this needs a device. The host can still prove the
# assertions discriminate, by pointing FILESTAT_SYS at a directory and FILESTAT_DIR at a missing
# path; both fail, and both failures name what they saw.
#
# Needs adb on PATH (or ANDROID_HOME/ANDROID_SDK_ROOT), and node plus the repo root when the APK
# has to be built. Everything it proves is emulator-confirmed or device-confirmed depending on
# where it ran; say which.
set -uo pipefail

SHOTS=${SHOTS:-shots}
mkdir -p "$SHOTS"
PKG=dev.ruu.filestat

if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then
  ANDROID_HOME="$ANDROID_SDK_ROOT"
fi
export PATH="${ANDROID_HOME:-/usr/local/lib/android/sdk}/platform-tools:$PATH"

hash_file() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }

apk=$(ls out/*filestat*.apk 2>/dev/null | head -1)
if [ -z "$apk" ] && command -v node >/dev/null 2>&1; then
  echo "== build the filestat probe" | tee -a "$SHOTS/taps.txt"
  node bin/ruu.js build android tests/filestat/probe.ruu --package="$PKG" \
    --name="Ruu FileStat" --version-code=1 --out=out >>"$SHOTS/filestat-build.txt" 2>&1 || true
  apk=$(ls out/*filestat*.apk 2>/dev/null | head -1)
fi
if [ -z "$apk" ]; then
  echo "::error::no filestat APK in out/ and it could not be built: fs::is_file on Android is UNPROVEN" | tee -a "$SHOTS/taps.txt"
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
hash_file "$apk" | tee -a "$SHOTS/install.txt"

adb logcat -c >/dev/null 2>&1 || true
adb shell input keyevent KEYCODE_HOME >/dev/null 2>&1 || true
sleep 1
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
sleep 1
adb shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  echo "::warning::could not write files/autorun.txt for $PKG (not debuggable?)" | tee -a "$SHOTS/taps.txt"
adb shell am start -n "$PKG/dev.ruu.app0.MainActivity" --es ruu_mode program 2>&1 | tee -a "$SHOTS/launch.txt"

# PASS or FAIL both end the wait: a refusal has to report its reason instead of timing out, and the
# assertion below is on PASS alone.
seen=""
i=0
while [ "$i" -lt 90 ]; do
  seen=$(adb logcat -d -s ruu:I 2>/dev/null | grep -F 'filestat ' | tail -30)
  if printf '%s\n' "$seen" | grep -qE 'filestat (PASS|FAIL)'; then break; fi
  if adb shell "run-as $PKG sh -c 'cat files/crashlog.txt'" 2>/dev/null | grep -qE 'filestat (PASS|FAIL)'; then
    seen=$(adb shell "run-as $PKG sh -c 'cat files/crashlog.txt'" 2>/dev/null | grep -F 'filestat ')
    break
  fi
  sleep 2
  i=$((i + 2))
done

{
  echo "== filestat payload"
  printf '%s\n' "$seen"
} | tee -a "$SHOTS/taps.txt"

# What the platform itself answers about the same paths, recorded next to the runtime's answers.
# toybox stat reads the kernel's own struct stat, so this is the column the runtime is checked
# against: a runtime whose st_mode reads st_nlink shows a mode with no file-type bits while this
# one shows 81a4 for a file and 41ed for a directory. The layout is then in the run, not inferred
# from whether the predicates happened to pass.
{
  echo "== platform stat (toybox), for the same paths the probe asked about"
  for p in /system/fonts/Roboto-Regular.ttf /system/fonts; do
    printf '%s ' "$p"
    adb shell "stat -c 'mode=%f nlink=%h size=%s' $p" 2>&1 | tr -d '\r'
  done
  printf 'own '
  adb shell "run-as $PKG sh -c \"stat -c 'mode=%f nlink=%h size=%s' files/filestat-probe.txt\"" 2>&1 | tr -d '\r'
} | tee -a "$SHOTS/filestat-stat.txt"

# Two of those are asserts, not records. toybox reads the kernel's own struct stat, so 81a4 for the
# font and 41ed for the directory are the platform saying "a regular file" and "a directory". If the
# runtime disagrees with that, the runtime is wrong and this run fails. The app's own file stays a
# record: its mode depends on the umask the app runs under.
toy_bad=0
toy_file=$(adb shell "stat -c '%f' /system/fonts/Roboto-Regular.ttf" 2>/dev/null | tr -d '\r')
toy_dir=$(adb shell "stat -c '%f' /system/fonts" 2>/dev/null | tr -d '\r')
case "$toy_file" in
  81a4) echo "platform: /system/fonts/Roboto-Regular.ttf is 81a4, a regular file with 0644" | tee -a "$SHOTS/taps.txt" ;;
  *) echo "::error::platform stat says Roboto-Regular.ttf is '${toy_file:-unknown}', not 81a4, so this image does not hold the premise the is_file check rests on" | tee -a "$SHOTS/taps.txt"; toy_bad=1 ;;
esac
case "$toy_dir" in
  41ed) echo "platform: /system/fonts is 41ed, a directory with 0755" | tee -a "$SHOTS/taps.txt" ;;
  *) echo "::error::platform stat says /system/fonts is '${toy_dir:-unknown}', not 41ed, so this image does not hold the premise the is_dir check rests on" | tee -a "$SHOTS/taps.txt"; toy_bad=1 ;;
esac
if [ "$toy_bad" != 0 ]; then
  adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
  exit 1
fi

# One matcher for every branch, and a self-test that runs before it is trusted. Run 47666263483 had the
# PASS branch on `grep -qx 'filestat PASS'` - which requires the whole line to equal that string -
# while the lines carry a logcat prefix and timestamp, so it could never match on any run, and the
# FAIL branch used a substring and worked. Two paths that must agree disagreed, and the one that
# could never match printed "fs::is_file on Android is UNPROVEN", a claim about the product made by a
# defect in the checker. A matcher nobody has seen accept is exactly as dangerous as a gate nobody
# has seen refuse.
match_line() { # match_line <lines> <text> -> 0 when any line contains the text
  printf '%s\n' "$1" | grep -qF -- "$2"
}
matcher_selftest() {
  local bad=0
  local prefixed='12-06 15:30:13.791  8799  8835 I ruu     : filestat PASS'
  match_line "$prefixed" 'filestat PASS' || { echo "::error::matcher self-test: a prefixed PASS line was not found" >&2; bad=1; }
  match_line 'filestat PASS' 'filestat PASS' || { echo "::error::matcher self-test: a bare PASS line was not found" >&2; bad=1; }
  if match_line 'filestat FAIL is_file is false for a file this program just created' 'filestat PASS'; then
    echo "::error::matcher self-test: a FAIL line matched PASS" >&2; bad=1
  fi
  if match_line 'no filestat line here at all' 'filestat PASS'; then
    echo "::error::matcher self-test: unrelated text matched PASS" >&2; bad=1
  fi
  if [ "$bad" != 0 ]; then
    echo "::error::the filestat matcher cannot be trusted, so nothing below it can be" | tee -a "$SHOTS/taps.txt"
    exit 1
  fi
  echo "matcher self-test: prefixed, bare, FAIL and unrelated lines all answer correctly" | tee -a "$SHOTS/taps.txt"
}
matcher_selftest

if match_line "$seen" 'filestat PASS'; then
  echo "filestat: is_file, is_dir, exists and size answer correctly on this runtime" | tee -a "$SHOTS/taps.txt"
  adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
  exit 0
fi

if match_line "$seen" 'filestat FAIL'; then
  echo "::error::filestat reported FAIL: the runtime's file system answers are wrong on this Android" | tee -a "$SHOTS/taps.txt"
else
  echo "::error::filestat never reported: no PASS and no FAIL line reached this script, so is_file on Android is UNPROVEN" | tee -a "$SHOTS/taps.txt"
fi
{
  echo "== filestat failure state"
  adb shell dumpsys package "$PKG" 2>/dev/null | grep -E "versionName|versionCode" | head -2
  echo "== logcat (ruu)"
  adb logcat -d -s ruu:I 2>/dev/null | tail -40
  echo "== files"
  adb shell "run-as $PKG sh -c 'ls -l files; for f in files/*; do echo \"== \$f\"; cat \"\$f\"; echo; done'" 2>&1
} > "$SHOTS/filestat-fail.txt" 2>&1 || true
adb shell am force-stop "$PKG" >/dev/null 2>&1 || true
exit 1
