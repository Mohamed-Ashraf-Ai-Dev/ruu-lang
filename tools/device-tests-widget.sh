#!/bin/bash
# Device test for the home-screen widget's data path, and for the one half a program cannot see.
#
# channel::widget_set writes files/widget_text.txt; RuuWidgetProvider reads it and pushes it into a
# RemoteViews when the launcher asks. The program can print its own side (set, state, stored). What it
# cannot see is whether the SYSTEM registered the provider at all - that is `dumpsys appwidget`, and it
# is the assertion that makes this a device row rather than a host one.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.widgetprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in widget/.
#
# WHAT IT CANNOT PROVE, said plainly: that a launcher DRAWS the widget. A fresh image has no widget
# instance on its home screen, so widget_set answers 0 instances updated - that is reported, and it is
# not a failure. An image whose `dumpsys appwidget` cannot answer is UNPROVEN with that reason.
#
# WRAPPER ENTRY, so a reader can check this row in one grep instead of after a 20-minute emulator run:
#   service "widget", ops "set <text>" and "state"
#   compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java, method svcWidget
#   replies "<id> ok <n>" - a bare count, which is what channel::widget_set parses
# The check below reads that file when it is present and fails by name if the service is not
# dispatched, so a row written against a plan cannot get as far as the emulator again.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.widgetprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
WANT_TEXT="ruu-probe-widget"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/widget"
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
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'set=\|state=\|stored='; } || true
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
widget_registry() { "$ADB" shell dumpsys appwidget 2>&1 | tr -d '\r'; }

# wrapper_entry <service> <method>: the row names the wrapper code it depends on, and checks it when
# the source is in the tree. A missing service is a FAIL here, before the install, not a protocol
# error 20 minutes into a run.
wrapper_entry() {
  local svc="$1" method="$2" java hit mhit
  java="$(dirname "$0")/../compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java"
  say "== wrapper entry: service \"$svc\", MainActivity.$method"
  if [ ! -f "$java" ]; then
    say "   (no wrapper source beside this script, so the entry was not checked: running from an installed copy)"
    return 0
  fi
  hit=$(grep -n "svc.equals(\"$svc\")" "$java" | head -1)
  if [ -z "$hit" ]; then
    fail "the wrapper at $java does not dispatch \"$svc\", so this row cannot pass: MainActivity.$method is missing"
    return 1
  fi
  mhit=$(grep -n "$method(" "$java" | head -1)
  if [ -z "$mhit" ]; then
    fail "MainActivity dispatches \"$svc\" but has no $method, so this row cannot pass"
    return 1
  fi
  say "   dispatch: ${java}:${hit%%:*}  $hit"
  say "   method:   ${java}:${mhit%%:*}  $mhit"

}

wrapper_entry "widget" "svcWidget" || { verdict; exit 1; }

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/widget-probe"
  verdict; exit 0
fi
if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"; "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no widget text was written"
  verdict; exit 1
fi

reg="$(widget_registry)"
case "$reg" in
  *"$PKG"*) ;;
  "") unproven "dumpsys appwidget answered nothing, so the system's widget registry cannot be read here"; verdict; exit 1 ;;
esac

say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"
"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'rm -f files/widget_text.txt'" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

if ! wait_for "stored=" "$WAIT_S"; then
  unproven "the program never printed stored=, so widget_set never ran"
  verdict; exit 1
fi
p="$(payload)"; printf '%s\n' "$p" | tee -a "$LOG"
set_n=$(field set "$p"); state_n=$(field state "$p"); stored=$(field stored "$p")
say "== what the program printed: set=$set_n state=$state_n stored=$stored"

case "$set_n" in
  ''|*[!0-9]*) fail "widget_set answered '$set_n', which is not a count" ;;
  0)           pass "widget_set answered 0 instances updated, which is right on an image with no widget on its home screen" ;;
  *)           pass "widget_set answered $set_n instances updated" ;;
esac
case "$state_n" in
  ''|*[!0-9]*) fail "widget_state answered '$state_n', which is not a count" ;;
  *)           pass "widget_state answered $state_n" ;;
esac
if [ "$stored" = "$WANT_TEXT" ]; then
  pass "files/widget_text.txt holds the text the program set, which is the file the provider reads"
else
  fail "files/widget_text.txt holds '$stored' where the program set '$WANT_TEXT'"
fi

# THE DEVICE-ONLY ASSERTION: the system knows this package's provider. The manifest's receiver and
# meta-data are what put it there, and nothing on the host can see it.
reg="$(widget_registry)"
printf '%s\n' "$reg" | tee -a "$SHOTS/appwidget.txt" >/dev/null
case "$reg" in
  *"$PKG"*) pass "the system's widget registry names a provider for $PKG, so the manifest's receiver reached AppWidgetManager" ;;
  *)        fail "dumpsys appwidget does not name $PKG: the provider was not registered, so no widget could ever draw" ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
