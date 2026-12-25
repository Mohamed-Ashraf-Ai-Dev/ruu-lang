#!/bin/bash
# Device test for video playback: a real file, decoded by the device's own MediaPlayer.
#
# channel::video_play hands a source to the wrapper, which copies a `file` source into the app's own
# files and starts a VideoView. The reply is "playing <w> <h>" ONCE THE MEDIAPLAYER HAS PREPARED IT,
# so those dimensions are the platform's answer about a file this run wrote - a build that never
# decoded anything cannot report 160 120.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.videoprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in video/.
#
# WHAT IT CANNOT PROVE: playback quality, or a phone's hardware decoder. This proves the file reached
# MediaPlayer, that the platform reported the frame size, and that pause/resume/stop answered.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.videoprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
WANT_DIMS="160 120"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/video"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="$(mktemp -d "${TMPDIR:-/tmp}/ruu-device-XXXXXX")"; fi
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0; FAILS=0; SKIPS=0; UNPROVEN=0
say()      { echo "$*" | tee -a "$LOG"; }
pass()     { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail()     { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
skip()     { SKIPS=$((SKIPS + 1)); say "SKIP: $*"; }
unproven() { UNPROVEN=$((UNPROVEN + 1)); say "UNPROVEN $*"; }
verdict()  { say "== $((PASSES + FAILS)) assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven"; }

# field <key> <payload>: the text after "key=" on the last line carrying it, whatever prefix the log
# put in front - adb logcat writes "MM-DD hh:mm:ss.mmm  pid  tid I ruu :" before every line.
field() {
  printf '%s\n' "$2" | grep -aE "(^|[^A-Za-z0-9_])$1=" | tail -1 | sed -E "s/.*[^A-Za-z0-9_]$1=//; s/^$1=//"
}
payload() {
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'write=\|play=\|state=\|pause=\|resume=\|stop=\|end='; } || true
}
wait_for() {
  local want="$1" limit="$2" waited=0
  while [ "$waited" -lt "$limit" ]; do
    if payload | grep -qF -- "$want"; then return 0; fi
    sleep 1
    waited=$((waited + 1))
  done
  return 1
}

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/video-probe"
  verdict; exit 0
fi
if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"; "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no video was played"
  verdict; exit 1
fi

say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"
"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'rm -f files/probe.mp4'" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

if ! wait_for "end=" "$WAIT_S"; then
  unproven "the program never printed end=, so the playback sequence did not finish"
  verdict; exit 1
fi
p="$(payload)"; printf '%s\n' "$p" | tee -a "$LOG"
write=$(field write "$p"); play=$(field play "$p"); state=$(field state "$p")
pause=$(field pause "$p"); resume=$(field resume "$p"); stop=$(field stop "$p"); end=$(field end "$p")
say "== what the program printed: write=$write play=$play state=$state pause=$pause resume=$resume stop=$stop end=$end"

case "$write" in
  ok) pass "the bundled MP4 reached the app's own files directory" ;;
  *)  fail "writing the bundled MP4 answered '$write'" ;;
esac
case "$play" in
  playing\ "$WANT_DIMS") pass "MediaPlayer prepared the file and reported $WANT_DIMS, the frame size it was encoded at" ;;
  playing\ *)            fail "MediaPlayer reported '$play' where the file is $WANT_DIMS" ;;
  ERR*)                  fail "video_play answered '$play': the file was not decoded" ;;
  *)                     fail "video_play answered '$play'" ;;
esac
case "$pause" in true) pass "video_pause answered true" ;; *) fail "video_pause answered '$pause'" ;; esac
case "$resume" in true) pass "video_resume answered true" ;; *) fail "video_resume answered '$resume'" ;; esac
case "$stop" in true) pass "video_stop answered true" ;; *) fail "video_stop answered '$stop'" ;; esac
case "$end" in
  stopped|idle|ended) pass "the state after the stop is '$end'" ;;
  *)                  fail "the state after the stop is '$end'" ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
