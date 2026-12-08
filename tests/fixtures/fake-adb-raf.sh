#!/bin/bash
# A stand-in for adb that plays back one APK Raf session, so tools/device-tests-raf.sh can be tested
# on a host. The device lane is the only place the app actually runs, and nothing in our sandboxes
# can boot an emulator, so what is proved here is the part that decides whether that lane means
# anything: that the script reads the app's own lines, and that it passes when the app did the work
# and fails when it did not.
#
# The three shapes that matter are the three ways this script's first device run accused a working
# app of being broken, so each one is a mode here rather than a story in a commit message:
#
#   lag         the package list answers empty for two seconds after an install that reported
#               Success, then carries the package - the race that produced "installed: dev.raf.apkraf
#               is not in the package list after an install that reported success" while the device's
#               own logcat showed the app process running
#   origin      the app's surface starts 128 px below the top of the screen, so every touch line reads
#               raw == local - the shape in which the script's own mapping read a tap aimed at logical
#               192 as 234, and one aimed at 707 as 749
#   latemarker  the scan's done line arrives 3 s after its start line - the gap in which a single grep
#               for the done line, run the instant the start appeared, called a finished scan
#               unfinished while the failure message's own tail quoted the done line
#
# FAKE_ADB_STATE (required): the directory the stub keeps its state in.
# FAKE_ADB_APK   (required): the bytes the extract writes into Downloads - the real fixture APK, so
#                            the pull/unzip/sha256 assertions run against a real one.
# FAKE_MODE:
#   good        every assertion should pass: list immediate, surface at (0,0), markers prompt
#   lag         the package list lags the install by two seconds (the script must wait for it)
#   origin      the surface origin is (0,128) (the script must take it off before scaling)
#   latemarker  the done marker arrives three seconds late (the script must wait for it)
#   nopkg       DELIBERATE NEGATIVE CONTROL - do not "fix" this mode. The package never appears, so
#               the waiting check must still FAIL, and its message must quote the device's own
#               Start proc line
#   zeroscan    the scan finishes with 0 entries, which must FAIL: a list the user would see empty
#   crash       the app throws after the scan, so the crash assertion must FAIL and quote the block
#
# Every command the script does not issue is named on stderr and exits 97, so a fixture gap reads as
# a fixture gap instead of as a product failure.
set -uo pipefail
S="${FAKE_ADB_STATE:?FAKE_ADB_STATE is required}"
APKSRC="${FAKE_ADB_APK:?FAKE_ADB_APK is required}"
MODE="${FAKE_MODE:-good}"
mkdir -p "$S/downloads"
L="$S/lines.txt"
touch "$L"
PKG="dev.raf.apkraf"
SW=1080; SH=2208; LOGICAL=736

case "$MODE" in
  origin) SOX=0; SOY=128 ;;
  *)      SOX=0; SOY=0 ;;
esac
case "$MODE" in
  latemarker) DONE_DELAY=3 ;;
  *)          DONE_DELAY=1 ;;
esac

append() { printf '%s\n' "$*" >> "$L"; }
count() { cat "$S/$1" 2>/dev/null || echo 0; }

cmd="${1:-}"
shift || true

case "$cmd" in
  get-state) echo device; exit 0 ;;
  install)
    echo "Performing Streamed Install"
    echo "Success"
    date +%s > "$S/installed_at"
    # The CI job launches the app before the script runs, so the device's own Start proc line is in
    # the buffer by the time anything looks. That line is what makes a genuinely missing package
    # distinguishable from a list that had not caught up, so the stub carries it from here.
    append "I/ActivityManager(  520): Start proc 29136:$PKG/u0a196 for next-top-activity {dev.raf.apkraf/dev.ruu.app0.MainActivity}"
    exit 0 ;;
  logcat)
    # `logcat -c` clears, `logcat -d` dumps, and the streaming form the script backgrounds follows
    # the file, so a line the app writes later really does arrive later.
    case "${1:-}" in
      -c) : > "$L"; exit 0 ;;
      -d) cat "$L"; exit 0 ;;
      *)  exec tail -f -n +1 "$L" ;;
    esac ;;
  exec-out)
    printf '\x89PNG\r\n\x1a\nfake-png-bytes'
    exit 0 ;;
  pull)
    cp "$S/downloads/$(basename "${1:-}")" "${2:-}" ;;
  shell) : ;;
  *)
    echo "fake-adb-raf: UNIMPLEMENTED: $cmd $*" >&2
    exit 97 ;;
esac

case "${1:-}" in
  wm)
    echo "Physical size: ${SW}x$(( SH + SOY ))"; exit 0 ;;
  pm)
    echo $(( $(count pm_calls) + 1 )) > "$S/pm_calls"
    case "$MODE" in
      nopkg) exit 0 ;;
      lag)
        now=$(date +%s)
        at=$(cat "$S/installed_at" 2>/dev/null || echo "$now")
        [ $(( now - at )) -ge 2 ] && echo "package:$PKG"
        exit 0 ;;
      *) echo "package:$PKG"; exit 0 ;;
    esac ;;
  dumpsys)
    echo "Packages:"
    echo "  Package [$PKG] (1a2b3c):"
    echo "    requested permissions:"
    echo "      android.permission.QUERY_ALL_PACKAGES: granted=true, flags=[ INSTALLED ]"
    echo "      android.permission.INTERNET: granted=true"
    exit 0 ;;
  ls)
    ls -1 "$S/downloads" 2>/dev/null
    exit 0 ;;
  am)
    shift
    [ "${1:-}" = "force-stop" ] && exit 0
    echo "Starting: Intent { cmp=$PKG/dev.ruu.app0.MainActivity }"
    echo "Status: ok"
    echo "LaunchState: COLD"
    (
      append "I/ActivityManager(  520): Start proc 29136:$PKG/u0a196 for next-top-activity {dev.raf.apkraf/dev.ruu.app0.MainActivity}"
      sleep 0.3; append "mark surface ${SW}x${SH} logical ${LOGICAL}"
      sleep 0.3; append "mark scan 228 packages via direct"
      sleep "$DONE_DELAY"
      if [ "$MODE" = "zeroscan" ]; then
        append "mark scan done 0 entries, 0 exchanges"
      else
        append "mark scan done 228 entries, 688 exchanges"
      fi
      if [ "$MODE" = "crash" ]; then
        append "E/AndroidRuntime(29136): FATAL EXCEPTION: main"
        append "E/AndroidRuntime(29136): Process: $PKG, PID: 29136"
        append "E/AndroidRuntime(29136): java.lang.IllegalStateException: scan"
        append "E/AndroidRuntime(29136): \tat dev.ruu.app0.MainActivity.scan(MainActivity.java:1)"
      fi
    ) >/dev/null 2>&1 &
    exit 0 ;;
  input)
    # input tap <x> <y>: the app logs the touch it received, in window coordinates that equal the
    # screen's because the window starts at the surface origin - which is exactly the device's shape.
    n=$(( $(count taps) + 1 )); echo "$n" > "$S/taps"
    x="${3:-0}"; y="${4:-0}"
    append "input down raw=$x,$y local=$x,$y surfaceOnScreen=$SOX,$SOY"
    # The third tap is the sheet's Extract button; the app answers it by writing an APK.
    # Written under a dot name and renamed into place: a partial copy that a poll of `ls` could see
    # would make the pull/unzip assertion fail on the fixture's own timing rather than on the script.
    if [ "$n" -ge 3 ]; then
      cp "$APKSRC" "$S/downloads/.extracting" && mv "$S/downloads/.extracting" "$S/downloads/RuuExtracted.apk"
    fi
    exit 0 ;;
  stat)
    f="$S/downloads/$(basename "${!#}")"
    [ -f "$f" ] && wc -c < "$f" | tr -d ' '
    exit 0 ;;
  sha256sum)
    f="$S/downloads/$(basename "${!#}")"
    [ -f "$f" ] && sha256sum "$f"
    exit 0 ;;
  pidof) echo 4242; exit 0 ;;
  logcat) cat "$L"; exit 0 ;;
  *)
    echo "fake-adb-raf: UNIMPLEMENTED: shell $*" >&2
    exit 97 ;;
esac
exit 0
