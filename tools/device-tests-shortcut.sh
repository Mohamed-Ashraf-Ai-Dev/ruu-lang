#!/bin/bash
# Device test for app shortcuts, checked against the PLATFORM'S OWN registry.
#
# channel::shortcut_set publishes through ShortcutManager, shortcut_list reads what the platform
# holds, shortcut_remove takes one away. A round trip through the wrapper proves the wrapper; this
# suite asks the system: `adb shell cmd shortcut get-shortcuts --package <pkg>` while the shortcut is
# published, and again after the program removes it. That is the assertion a host cannot make.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.shortcutprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in shortcut/.
#
# WHAT IT CANNOT PROVE: an emulator's launcher is not a person's. This proves the platform accepted,
# listed and dropped the shortcut; it says nothing about how a home screen draws it. An image whose
# `cmd shortcut` cannot answer is UNPROVEN with that reason, not green.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.shortcutprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
SHORTCUT_ID="ruu-probe"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/shortcut"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-shortcut"; fi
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
verdict()  { say "== $((PASSES + FAILS)) assertions, $FAILS failed, $SKIPS skipped, $UNPROVEN unproven"; }

# field <key> <payload>: the text after "key=" on the last line carrying it, whatever prefix the log
# put in front - adb logcat writes "MM-DD hh:mm:ss.mmm  pid  tid I ruu :" before every line.
field() {
  printf '%s\n' "$2" | grep -aE "(^|[^A-Za-z0-9_])$1=" | tail -1 | sed -E "s/.*[^A-Za-z0-9_]$1=//; s/^$1=//"
}

payload() {
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'set=\|list=\|ready=\|removed=\|after='; } || true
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

# platform_shortcuts: what the system says this package publishes. The whole point of the row.
platform_shortcuts() {
  "$ADB" shell cmd shortcut get-shortcuts --package "$PKG" 2>&1 | tr -d '\r'
}

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/shortcut-probe"
  verdict
  exit 0
fi

if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"
  "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no shortcut was published"
  verdict
  exit 1
fi

# Can this image answer the question at all? A `cmd shortcut` that cannot list is a different answer
# from a shortcut that was not published, and the difference is the whole row.
probe=$(platform_shortcuts)
case "$probe" in
  *Unknown\ command*|*Unknown\ service*|*not\ found*|*Exception*)
    unproven "this image cannot answer 'cmd shortcut get-shortcuts' ($probe), so the platform's own registry cannot be read and the row is unprovable here"
    verdict
    exit 1 ;;
esac

say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"
"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

if ! wait_for "ready=1" "$WAIT_S"; then
  unproven "the program never printed ready=1, so it never published a shortcut to look for"
  verdict
  exit 1
fi

p="$(payload)"
set_n=$(field set "$p")
list=$(field list "$p")
case "$set_n" in
  ''|*[!0-9]*) fail "shortcut_set answered '$set_n', which is not a count" ;;
  *)           pass "shortcut_set published through the wrapper (set=$set_n)" ;;
esac
case "$list" in
  *"$SHORTCUT_ID"*) pass "shortcut_list names the published shortcut ($list)" ;;
  *)                fail "shortcut_list does not name '$SHORTCUT_ID': got '$list'" ;;
esac

# THE DEVICE-ONLY ASSERTION: the platform's registry, not the wrapper's answer.
say "== the platform's own registry, while the shortcut is published"
while_list="$(platform_shortcuts)"
printf '%s\n' "$while_list" | tee -a "$SHOTS/platform-while.txt" >/dev/null
case "$while_list" in
  *"$SHORTCUT_ID"*) pass "the platform lists '$SHORTCUT_ID' for $PKG while it is published" ;;
  *)                fail "the platform does not list '$SHORTCUT_ID' for $PKG while the wrapper says it is published: $(printf '%s' "$while_list" | head -3)" ;;
esac

if ! wait_for "after=" "$WAIT_S"; then
  unproven "the program never printed after=, so the remove never finished"
  verdict
  exit 1
fi
p="$(payload)"
removed=$(field removed "$p")
after=$(field after "$p")
case "$removed" in
  ''|*[!0-9]*) fail "shortcut_remove answered '$removed'" ;;
  *)           pass "shortcut_remove answered $removed" ;;
esac
if [ "$after" = "0" ]; then
  pass "shortcut_list is empty after the remove"
else
  fail "shortcut_list still holds '$after' entries after the remove"
fi

say "== the platform's own registry, after the remove"
after_list="$(platform_shortcuts)"
printf '%s\n' "$after_list" | tee -a "$SHOTS/platform-after.txt" >/dev/null
case "$after_list" in
  *"$SHORTCUT_ID"*) fail "the platform still lists '$SHORTCUT_ID' after the program removed it, so the remove did not reach ShortcutManager" ;;
  *)                pass "the platform no longer lists '$SHORTCUT_ID'" ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
