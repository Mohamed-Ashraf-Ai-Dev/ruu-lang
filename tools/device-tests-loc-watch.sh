#!/bin/bash
# Device test for continuous location: the stream, not the last known fix.
#
# channel::loc_watch registers the platform's own listeners and the wrapper rewrites files/loc.txt on
# every delivered update; channel::loc_read parses one and channel::loc_stop ends it. This suite is
# the device half of that capability: it starts the watch, PUSHES two fixes through the emulator's own
# console, and asserts the coordinates that come back are the ones it pushed. A listener that never
# delivers and a file that never changes look identical from the program's side, so the pushed values
# are what makes this a measurement rather than a check that something printed.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.locwatchprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in loc-watch/.
#
# WHAT IT CANNOT PROVE: an emulator's location is a mock. This proves the permission, the listener
# path, the file the wrapper writes and the parser; it says nothing about a GPS receiver, about power
# cost, or about how long a real fix takes. On a device whose console refuses `geo fix`, the row is
# UNPROVEN with that reason rather than green.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.locwatchprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/loc-watch"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-loc-watch"; fi
mkdir -p "$SHOTS"
LOG="$SHOTS/log.txt"
: > "$LOG"

PASSES=0
FAILS=0
SKIPS=0
UNPROVEN=0
say()      { echo "$*" | tee -a "$LOG"; }
pass()     { PASSES=$((PASSES + 1)); say "PASS: $*"; }
fail()     { FAILS=$((FAILS + 1)); say "FAIL: $*"; }
skip()     { SKIPS=$((SKIPS + 1)); say "SKIP: $*"; }
unproven() { UNPROVEN=$((UNPROVEN + 1)); say "UNPROVEN $*"; }
# Assertions that reached a verdict, passes AND failures: tools/ci-device-run.sh sums this line.
verdict()  { say "== $((PASSES + FAILS)) assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven"; }

# field <key> <payload>: the text after "key=" on the last line carrying it, whatever prefix the log
# put in front - adb logcat writes "MM-DD hh:mm:ss.mmm  pid  tid I ruu :" before every line.
field() {
  printf '%s\n' "$2" | grep -aE "(^|[^A-Za-z0-9_])$1=" | tail -1 | sed -E "s/.*[^A-Za-z0-9_]$1=//; s/^$1=//"
}

payload() {
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'perm=\|watch=\|fix=\|fixes=\|stop='; } || true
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
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/loc-watch-probe"
  verdict
  exit 0
fi

if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"
  "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no listener was started"
  verdict
  exit 1
fi

# The grant the watch needs. The build declares both permissions when the program calls loc_watch;
# a run where the grant fails is reported as the reason, not as a product failure.
"$ADB" shell pm grant "$PKG" android.permission.ACCESS_FINE_LOCATION >/dev/null 2>&1 || true
"$ADB" shell pm grant "$PKG" android.permission.ACCESS_COARSE_LOCATION >/dev/null 2>&1 || true

# Can this image be told where it is? A console that refuses geo fix makes the whole row unprovable,
# and that is a different answer from a listener that does not deliver.
if ! "$ADB" emu geo fix 31.2357 30.0444 >/dev/null 2>&1; then
  unproven "the emulator console refused 'geo fix', so no fix can be pushed and a listener that delivers cannot be told from one that does not"
  verdict
  exit 1
fi

say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"
"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

if ! wait_for "watch=" "$WAIT_S"; then
  unproven "the program never printed watch=, so the watch was never started"
  verdict
  exit 1
fi
watch=$(field watch "$(payload)")
case "$watch" in
  watching\ *) pass "loc_watch started ($watch)" ;;
  *)           fail "loc_watch answered '$watch'" ;;
esac

# Two fixes, deliberately far apart so a stale value cannot match by accident: Cairo, then Alexandria.
say "== pushing two fixes through the emulator console"
"$ADB" emu geo fix 31.2357 30.0444 >/dev/null 2>&1 || fail "geo fix 1 refused"
sleep 3
"$ADB" emu geo fix 29.9187 31.2001 >/dev/null 2>&1 || fail "geo fix 2 refused"

if ! wait_for "fixes=" "$WAIT_S"; then
  unproven "the program never printed fixes=, so the read loop did not finish"
  verdict
  exit 1
fi

p="$(payload)"
printf '%s\n' "$p" | tee -a "$LOG"
fixes=$(field fixes "$p")
stop=$(field stop "$p")
say "== what the program printed: fixes=$fixes stop=$stop"
printf '%s\n' "$p" | grep -a 'fix=' | tee -a "$SHOTS/fixes.txt" >/dev/null

if [ "$fixes" = "2" ]; then
  pass "the program read two fixes from the watch"
else
  fail "the program read '$fixes' fixes where two were pushed"
fi

# The pushed coordinates, matched against what came back. geo fix takes lon then lat.
n=0
while IFS= read -r line; do
  n=$((n + 1))
  lat=$(printf '%s' "$line" | sed -E 's/.*[^A-Za-z0-9_]fix=[0-9]+ ([0-9.]+) .*/\1/')
  lon=$(printf '%s' "$line" | sed -E 's/.*[^A-Za-z0-9_]fix=[0-9]+ [0-9.]+ ([0-9.]+) .*/\1/')
  case "$n" in
    1) want_lat=30.0444; want_lon=31.2357 ;;
    2) want_lat=31.2001; want_lon=29.9187 ;;
    *) want_lat=""; want_lon="" ;;
  esac
  if [ -z "$want_lat" ]; then
    fail "a third fix arrived ($line) where only two were pushed"
    continue
  fi
  ok_lat=$(awk -v a="$lat" -v b="$want_lat" 'BEGIN{ d=a-b; if (d<0) d=-d; print (d < 0.01) ? 1 : 0 }')
  ok_lon=$(awk -v a="$lon" -v b="$want_lon" 'BEGIN{ d=a-b; if (d<0) d=-d; print (d < 0.01) ? 1 : 0 }')
  if [ "$ok_lat" = "1" ] && [ "$ok_lon" = "1" ]; then
    pass "fix $n carries the coordinates that were pushed ($lat, $lon)"
  else
    fail "fix $n is at $lat,$lon where the push was $want_lat,$want_lon - the listener delivered something other than what was sent"
  fi
done < <(printf '%s\n' "$p" | grep -a 'fix=')

case "$stop" in
  ''|*[!0-9]*) fail "loc_stop answered '$stop', which is not a count" ;;
  *)           pass "loc_stop answered $stop" ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
