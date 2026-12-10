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

# The idle-window assertion, in both directions. M0 is the newest line before the window opened.
# Run 48504254008 is the case the third and fourth controls exist for: the ps16k image's WebView
# crash-loop flooded the buffer, the launch's hand-off lines were evicted, and a count of 0 against
# an opening count of 2 was read as a hand-off. A rolled buffer now fails instead of passing.
M0='12-10 08:28:07.750'
sc_handoff_still 0 '12-10 08:27:58.664' "$M0" && ok "no hand-off inside the window, and the buffer still reaches past the marker" || no "a clean window was refused"
sc_handoff_still 1 '12-10 08:27:58.664' "$M0" && no "a hand-off inside the idle window was accepted" || ok "a hand-off inside the idle window fails"
sc_handoff_still 0 '12-10 08:29:05.214' "$M0" && no "a buffer that rolled past the window marker was accepted on a zero" || ok "a rolled buffer fails instead of passing on a zero (48504254008's shape)"
sc_handoff_still 0 '' "$M0" && no "an unreadable oldest line was accepted" || ok "an unreadable window fails instead of passing"

rolled=$(fixture rolled \
  '12-10 08:29:05.214   734   766 I ActivityManager: Start proc 5313:com.google.android.webview' \
  '12-10 08:29:22.333  2104  2104 I ruu     : touch: window raw=0')
LOG=$rolled
[ "$(sc_last_ts)" = '12-10 08:29:22.333' ] && ok "the newest line's own timestamp is read ($(sc_last_ts))" || no "sc_last_ts returned '$(sc_last_ts)'"
[ "$(sc_first_ts)" = '12-10 08:29:05.214' ] && ok "the oldest line's own timestamp is read ($(sc_first_ts))" || no "sc_first_ts returned '$(sc_first_ts)'"
[ "$(sc_handoffs_since "$M0")" = "0" ] && ok "a buffer that rolled past the marker counts no hand-off" || no "sc_handoffs_since returned '$(sc_handoffs_since "$M0")' on a rolled buffer"
window=$(fixture window \
  '12-10 08:28:00.000  2104  2104 I ruu     : gfx: surface replaced' \
  '12-10 08:28:30.000  2104  2104 I ruu     : gfx: surface replaced' \
  '12-10 08:28:40.000  2104  2104 I ruu     : touch: window raw=0')
LOG=$window
[ "$(sc_handoffs_since "$M0")" = "1" ] && ok "only the hand-off at or after the marker counts ($(sc_handoffs_since "$M0"))" || no "sc_handoffs_since returned '$(sc_handoffs_since "$M0")', expected 1"

# The padding rule as properties: a second application is a correction only when it grows, there are
# at most two in all, and the last one equals the window's insets. 48507316263 is the case the second
# control is for: b=0 applied, then b=66 as "correction 1", surface ending inside the bars.
sc_pad_ok_props "0:66" "0 66" 2340 2340 && ok "one application equal to the window's insets" || no "the ordinary edge-to-edge case was refused"
sc_pad_ok_props "0:0 0:66" "0 66" 2340 2340 && ok "a correction that grows the padding to the window (48507316263)" || no "48507316263's correct correction was refused"
sc_pad_ok_props "" "0 132" 2063 2340 && ok "no dispatch, nothing applied, the platform fitted the content (48494316796)" || no "a launch with no dispatch was refused"
sc_pad_ok_props "0:0 0:66 0:66" "0 66" 2340 2340 && no "three applications were accepted" || ok "a third application fails"
sc_pad_ok_props "0:66 0:0" "0 66" 2340 2340 && no "a shrinking correction was accepted" || ok "a shrink fails"
sc_pad_ok_props "0:66 0:66" "0 66" 2340 2340 && no "the same padding applied twice was accepted as a correction" || ok "a repeat is a re-pad loop and fails"
sc_pad_ok_props "0:0" "0 66" 2340 2340 && no "a final padding that disagrees with the window was accepted" || ok "a final padding short of the window fails"
sc_pad_ok_props "0:0 0:66" "0 66" 2063 2340 && no "padding applied to a window the platform had already fitted was accepted" || ok "padding a fitted window fails"

sc_pad_ok "0 66" "0 66" 2340 2340 && ok "edge to edge: the padding is the window's insets (48493788088)" || no "the edge-to-edge case was refused"
sc_pad_ok "none" "0 132" 2063 2340 && ok "the platform fitted the content and the app did not pad (48495229798)" || no "48495229798's shape was refused: a fitted window needs no padding"
sc_pad_ok "none" "0 66" 2340 2340 && no "edge to edge with nothing applied was accepted: the content is under the bar" || ok "edge to edge with nothing applied fails"
sc_pad_ok "0 132" "0 132" 2063 2340 && no "a fitted window that was padded again was accepted: the content is inset twice" || ok "padding a window the platform already fitted fails"
sc_pad_ok "0 0" "0 0" 2340 2340 && ok "edge to edge with no inset at all and no padding" || no "no insets and no padding was refused"
sc_pad_ok "0 66" "0 66" 0 2340 && no "an unreadable root height was accepted" || ok "an unreadable placement fails instead of passing"

# The derived count, in both directions. The steady-state phase now reads its own size from the file
# that defines it, because the hand-written copy of that size is what turned two runs today red while
# every assertion in them passed. A control has to prove the derivation follows an added assertion,
# otherwise it is just a number that happens to be right today.
n=$(sc_assertion_count assert_surface_stable "$HERE/surface-churn.sh")
[ "$n" -eq 8 ] && ok "the steady-state phase derives its own assertion count ($n)" \
  || no "the phase derived $n assertions, expected 8"
mut="$TMP/mutated-surface-churn.sh"
sed '/^assert_surface_stable() {/a\  as_check "control" "control" true' "$HERE/surface-churn.sh" > "$mut"
m=$(sc_assertion_count assert_surface_stable "$mut")
[ "$m" -eq 9 ] && ok "an assertion added to the phase raises its derived count ($m)" \
  || no "one assertion added to the phase derived $m, expected 9: the count would go stale exactly as it did in 48517943191"
# The derivation counts CALL SITES, not pattern matches. A commented-out assertion must not raise the
# count: if it did, the phase would claim more assertions than it runs and pass or fail for a reason
# that has nothing to do with the app.
cmt="$TMP/commented-surface-churn.sh"
sed '/^assert_surface_stable() {/a\  # as_check "control" "control" true' "$HERE/surface-churn.sh" > "$cmt"
k=$(sc_assertion_count assert_surface_stable "$cmt")
[ "$k" -eq 8 ] && ok "a commented-out assertion in the phase does not raise its derived count ($k)" \
  || no "a commented-out assertion raised the derived count to $k: the derivation counts pattern matches, not call sites"
z=$(sc_assertion_count no_such_phase "$HERE/surface-churn.sh")
[ "$z" -eq 0 ] && ok "a phase the derivation cannot find derives 0, which the phase refuses as broken" \
  || no "a missing phase derived $z instead of 0"

echo "--- surface self-test: $N ran, expected 29, $BAD failed"
[ "$N" -eq 29 ] || { echo "::error::the self-test ran $N controls, expected 29"; exit 1; }
[ "$BAD" -eq 0 ] || exit 1
echo "PASS surface self-test: both counts answer correctly in both directions"
