#!/bin/bash
# Controls for the two counts the surface assertion rests on. Each one is run in both directions on a
# crafted device log, so a check that has gone quiet fails here instead of passing a run.
#
# Why these two:
#   - run 48493788088 failed "one surface per instance" because the instance count took in the system's
#     Contacts line, so the count must ignore another process and must still see two real instances;
#   - run 48494316796 failed the padding check on a launch where the platform dispatched no insets at
#     all, so the check must allow zero applications there and still fail when an instance is dispatched
#     an inset twice.
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
SHOTS=$TMP
export SHOTS

N=0; BAD=0
ok() { N=$((N+1)); echo "PASS $*"; }
no() { N=$((N+1)); BAD=$((BAD+1)); echo "::error::FAIL $*"; }

# A device log with the app's own lines and the system noise around them.
fixture() { # name, then the lines
  local name=$1; shift
  printf '%s\n' "$@" > "$TMP/$name.txt"
  echo "$TMP/$name.txt"
}

# Load the real definitions, then point sc_log at a fixture. surface-churn.sh is functions only, so
# sourcing it here exercises the same code the drive runs.
. "$HERE/surface-churn.sh"
sc_log() { cat "$LOG"; }

contacts=$(fixture contacts '12-10 07:16:40.734  1806  1806 I ContactsPerf: VoicemailContentProvider.onCreate start')
one=$(fixture one \
  '12-10 07:16:40.734  1806  1806 I ContactsPerf: VoicemailContentProvider.onCreate start' \
  '12-10 07:16:48.027  2116  2116 I ruu     : onCreate start' \
  '12-10 07:16:49.869  2116  2243 I ruu     : gfx: surface replaced')
two=$(fixture two \
  '12-10 06:01:17.304  2116  2116 I ruu     : onCreate start' \
  '12-10 06:01:18.767  2116  2116 I ruu     : onCreate start')

LOG=$contacts; got=$(sc_instances)
[ "$got" = "0" ] && ok "an activity instance created by another process is not counted ($got)" \
  || no "a Contacts line counted as an app instance: sc_instances returned $got, expected 0"
LOG=$one; got=$(sc_instances)
[ "$got" = "1" ] && ok "one app instance beside a system line counts as one ($got)" \
  || no "the false red of 48493788088 is back: sc_instances returned $got, expected 1"
LOG=$two; got=$(sc_instances)
[ "$got" = "2" ] && ok "two app instances count as two ($got)" \
  || no "two real instances read as $got, expected 2"

sc_handoff_ok 1 1 && ok "one hand-off to one instance" || no "one hand-off to one instance was refused"
sc_handoff_ok 2 2 && ok "two hand-offs to two instances" || no "two hand-offs to two instances was refused"
sc_handoff_ok 2 1 && no "a second hand-off with no new instance was accepted" || ok "a hand-off with no new instance fails"
sc_handoff_ok 3 2 && no "48492630816's shape (three hand-offs, two instances) was accepted" || ok "three hand-offs across two instances fails (48492630816)"
sc_handoff_ok 0 1 && no "an instance with no hand-off at all was accepted" || ok "an instance with no hand-off fails"

sc_insets_ok 1 1 1 && ok "one dispatch with an inset, one instance, applied once" || no "the ordinary case was refused"
sc_insets_ok 0 1 0 && ok "no dispatch at all, nothing applied (48494316796's shape)" || no "a launch with no dispatch was refused"
sc_insets_ok 2 1 2 && no "one instance applied an inset twice and was accepted" || ok "one instance applied twice fails"
sc_insets_ok 0 1 1 && no "a non-zero dispatch arrived and nothing was applied" || ok "a non-zero dispatch with no application fails"
sc_insets_ok 1 1 0 && no "an application with no dispatch was accepted" || ok "an application with no dispatch fails"
sc_insets_ok 2 2 2 && ok "two instances, two dispatches, two applications" || no "the per-instance case was refused"

sc_pad_matches "0 132" "0 132" && ok "the padding the app fixed is the window's inset" || no "a matching padding was refused"
sc_pad_matches "none" "0 132" && no "48495229798's shape (window reports 0 132, nothing applied) was accepted" || ok "a window reporting an inset with nothing applied fails (48495229798)"
sc_pad_matches "0 0" "0 0" && ok "a window reporting no inset with no padding" || no "a window with no inset and no padding was refused"
sc_pad_matches "none" "none" && ok "neither side readable is not a disagreement" || no "both sides unreadable was refused"
sc_pad_matches "0 132" "none" && no "padding with no window inset to justify it was accepted" || ok "padding the window does not report fails"

echo "--- surface self-test: $N ran, expected 19, $BAD failed"
[ "$N" -eq 19 ] || { echo "::error::the self-test ran $N controls, expected 14"; exit 1; }
[ "$BAD" -eq 0 ] || exit 1
echo "PASS surface self-test: both counts answer correctly in both directions"
