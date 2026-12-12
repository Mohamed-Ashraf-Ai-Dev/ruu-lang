#!/bin/bash
# The launch-scoped instance count, proved in both directions on crafted logs. No emulator, seconds.
#
# The two directions that matter, because the defect this replaces was a count that could not tell
# them apart:
#   1. a log that still holds a PRIOR process's instance, then the force-stop, then the real launch
#      with ONE instance - must read 1. This is the log that read 2 for four heads.
#   2. a log where the target launch really builds TWO instances in its own pid - must read 2, and the
#      assertion "= 1" must therefore fail. A scope that cannot fail this is a scope that stopped
#      checking anything.
# Plus the refusals: no launch record, no instance after it, and a second launch inside the window.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/launch-instances.sh"
COMP=com.moashraf.masrofy/dev.ruu.app0.MainActivity
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
fails=0
check() { # name, expected, actual
  if [ "$2" = "$3" ]; then echo "PASS: $1 -> $3"; else echo "::error::$1: expected $2, got $3"; fails=$((fails+1)); fi
}
start() { printf '12-12 19:37:%s.000   491   929 I ActivityTaskManager: START u0 {flg=%s cmp=%s} from uid 2000\n' "$1" "$2" "$COMP"; }
inst()  { printf '12-12 19:37:%s.000  %s  %s I ruu     : onCreate start\n' "$1" "$2" "$2"; }

# 1. a prior process's instance, then the force-stop, then one instance in the real launch
{ start 09.875 0x10008000; inst 09.925 6582; printf '12-12 19:37:11.906  6582  6582 I ruu     : onDestroy\n'
  start 12.494 0x10000000; inst 12.734 6729; } > "$TMP/prior.log"
check "a prior process's instance is not counted" "6729 1" "$(launch_instances "$TMP/prior.log" "$COMP")"

# 2. a real double create inside the target launch, same pid: the count must see both
{ start 12.494 0x10000000; inst 12.734 6729; inst 13.901 6729; } > "$TMP/double.log"
out=$(launch_instances "$TMP/double.log" "$COMP"); check "a real double create reads 2" "6729 2" "$out"
[ "$out" = "6729 1" ] && { echo "::error::the double create would pass the one-instance assertion"; fails=$((fails+1)); }

# 3. refusals
{ inst 09.925 6582; } > "$TMP/nostart.log"
launch_instances "$TMP/nostart.log" "$COMP" >/dev/null 2>"$TMP/e1" && { echo "::error::no launch record was not refused"; fails=$((fails+1)); } || echo "PASS: no launch record is refused ($(cat "$TMP/e1"))"
{ start 12.494 0x10000000; } > "$TMP/noinst.log"
launch_instances "$TMP/noinst.log" "$COMP" >/dev/null 2>"$TMP/e2" && { echo "::error::a launch with no instance was not refused"; fails=$((fails+1)); } || echo "PASS: a launch with no instance is refused ($(cat "$TMP/e2"))"
# ambiguous: the same pid built an instance before this launch, so the count is not attributable
{ start 12.494 0x10000000; inst 12.734 6729; start 14.000 0x10000000; inst 14.100 6729; } > "$TMP/two.log"
launch_instances "$TMP/two.log" "$COMP" >/dev/null 2>"$TMP/e3" && { echo "::error::an unattributable count was not refused"; fails=$((fails+1)); } || echo "PASS: an instance in the same pid before the launch is refused ($(cat "$TMP/e3"))"
# ambiguous: two processes after one launch
{ start 12.494 0x10000000; inst 12.734 6729; inst 13.001 6730; } > "$TMP/twopid.log"
launch_instances "$TMP/twopid.log" "$COMP" >/dev/null 2>"$TMP/e4" && { echo "::error::instances in two processes were not refused"; fails=$((fails+1)); } || echo "PASS: instances in two processes after one launch are refused ($(cat "$TMP/e4"))"

[ "$fails" = "0" ] || { echo "::error::$fails control(s) failed"; exit 1; }
echo "launch-scoped instance count: both directions and three refusals, all as declared"
