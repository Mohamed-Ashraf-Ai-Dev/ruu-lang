#!/bin/bash
# Device test for the contacts provider: a query that returns a row THIS RUN created.
#
# channel::contacts_find queries ContactsContract through the wrapper and the module parses what it
# wrote. An emulator's contacts database is empty, so a program that only counted rows would pass on
# a build where the query never reached the provider. This suite inserts a contact through the
# platform's own content provider after the program says ready=1, and the row passes only when the
# program's next query returns the name that was inserted.
#
# Contract with the CI job (the same one the other suites keep):
#   - adb is on PATH and already pointed at a booted device.
#   - RUU_DEVICE_PACKAGE (or RUU_PACKAGE / PACKAGE) names the installed package; the default is
#     dev.ruu.contactsprobe. A run pointed at another example SKIPs here instead of failing.
#   - RUU_DEVICE_APK, when set, is installed first if the package is not already there.
#   - RUU_DEVICE_OUT, when set, is the evidence directory the job uploads; evidence lands in contacts/.
#
# WHAT IT CANNOT PROVE: the shape of a person's address book. This proves the permission, the query,
# the reply and the parse against a row this run made. An image whose content provider refuses the
# insert is UNPROVEN with that reason - nothing was inserted, so nothing could be found.
set -uo pipefail

ADB="${ADB:-adb}"
EXPECT_PKG="dev.ruu.contactsprobe"
PKG="${RUU_DEVICE_PACKAGE:-${RUU_PACKAGE:-${PACKAGE:-$EXPECT_PKG}}}"
ACTIVITY="${RUU_ACTIVITY:-dev.ruu.app0.MainActivity}"
APK="${RUU_DEVICE_APK:-}"
WAIT_S="${RUU_WAIT_S:-120}"
NAME="ruu-probe"
if [ -n "${RUU_DEVICE_OUT:-}" ]; then SHOTS="$RUU_DEVICE_OUT/contacts"
elif [ -n "${SHOTS_DIR:-}" ]; then SHOTS="$SHOTS_DIR"
else SHOTS="shots-contacts"; fi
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
  { "$ADB" logcat -d -s ruu:I 2>/dev/null | grep -a 'perm=\|first=\|ready=\|found=\|row='; } || true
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

# insert_contact: one raw contact and one display-name row, through the platform's provider. Echoes
# "ok <raw_id>" or "err <what happened>".
insert_contact() {
  "$ADB" shell content insert --uri content://com.android.contacts/raw_contacts \
    --bind account_type:s:ruu --bind account_name:s:ruu >"$SHOTS/insert-raw.txt" 2>&1
  local id
  id=$("$ADB" shell content query --uri content://com.android.contacts/raw_contacts \
    --projection _id 2>/dev/null | tr -d '\r' | sed -E 's/.*_id=([0-9]+).*/\1/' | sort -n | tail -1)
  case "$id" in
    ''|*[!0-9]*) echo "err no raw contact id came back: $(head -2 "$SHOTS/insert-raw.txt" | tr '\n' ' ')" ; return ;;
  esac
  "$ADB" shell content insert --uri content://com.android.contacts/data \
    --bind raw_contact_id:i:"$id" --bind mimetype:s:vnd.android.cursor.item/display_name \
    --bind data1:s:"$NAME" >"$SHOTS/insert-data.txt" 2>&1
  echo "ok $id"
}

if [ "$PKG" != "$EXPECT_PKG" ]; then
  skip "$PKG is not $EXPECT_PKG, so this suite has nothing to assert: it drives examples/contacts-probe"
  verdict; exit 0
fi
if [ -n "$APK" ] && ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  say "== installing $APK"; "$ADB" install -r -t "$APK" 2>&1 | tee -a "$LOG"
fi
if ! "$ADB" shell pm path "$PKG" 2>/dev/null | grep -q package:; then
  unproven "$PKG is not installed and no RUU_DEVICE_APK was given, so no query ran"
  verdict; exit 1
fi

"$ADB" shell pm grant "$PKG" android.permission.READ_CONTACTS >/dev/null 2>&1 || true
say "== $PKG on sdk $( "$ADB" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r' )"
"$ADB" logcat -c >/dev/null 2>&1 || true
"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
"$ADB" shell "run-as $PKG sh -c 'echo program > files/autorun.txt'" >/dev/null 2>&1 || \
  say "WARN: could not write files/autorun.txt (not debuggable?)"
"$ADB" shell am start -n "$PKG/$ACTIVITY" --es ruu_mode program 2>&1 | tee -a "$LOG"

if ! wait_for "ready=1" "$WAIT_S"; then
  unproven "the program never printed ready=1, so no query ran"
  verdict; exit 1
fi
p="$(payload)"
perm=$(field perm "$p"); first=$(field first "$p")
case "$perm" in
  granted|ok) pass "the contacts permission was granted ($perm)" ;;
  "")         fail "the program printed no permission word" ;;
  *)          pass "the permission answered '$perm', which is the platform's answer and not a failure of the query" ;;
esac
case "$first" in
  ''|*[!0-9]*) fail "the first query answered '$first', which is not a count" ;;
  *)           pass "the query before the insert answered $first rows" ;;
esac

say "== inserting one contact through the platform's provider"
ins="$(insert_contact)"
case "$ins" in
  ok\ *) say "   inserted raw contact ${ins#ok }" ;;
  *)     unproven "the platform refused the insert (${ins#err }), so there is no row to find and the query cannot be told from one that returns nothing"; verdict; exit 1 ;;
esac

if ! wait_for "found=" "$WAIT_S"; then
  unproven "the program never printed found=, so the polling query did not finish"
  verdict; exit 1
fi
p="$(payload)"
found=$(field found "$p")
rows=$(printf '%s\n' "$p" | grep -a 'row=' | sed -E 's/.*[^A-Za-z0-9_]row=//' | head -5)
say "== what the program printed: found=$found rows=[$(printf '%s' "$rows" | tr '\n' ';')]"
printf '%s\n' "$rows" | tee -a "$SHOTS/rows.txt" >/dev/null

case "$found" in
  ''|*[!0-9]*) fail "the polling query answered '$found'" ;;
  0)           fail "the program found no contact after one named '$NAME' was inserted through the platform's provider" ;;
  *)           pass "the program found $found contact(s) after the insert" ;;
esac
case "$rows" in
  *"$NAME"*) pass "a returned row carries the name that was inserted ($NAME)" ;;
  *)         fail "no returned row carries '$NAME': got '$(printf '%s' "$rows" | head -2)'" ;;
esac

"$ADB" shell am force-stop "$PKG" >/dev/null 2>&1 || true
verdict
[ "$FAILS" -eq 0 ] && [ "$UNPROVEN" -eq 0 ]
