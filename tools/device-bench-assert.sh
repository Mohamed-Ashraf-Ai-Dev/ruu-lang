#!/bin/bash
# Decide whether a logcat capture from a measurement build contains a whole bench run.
#
# A bench that writes its rows to a log has two ways to lie. It can fail to start, which reads as a
# fast device with an empty table, and it can stop halfway, which reads as a short table. So the
# stamp is asserted before a single row is read, and the row count is asserted against the count the
# stamp itself declares - a window that quietly returns four rows out of five is the shape that
# produced false passes earlier today.
#
# usage: device-bench-assert.sh <logcat file> [expected rows]
# exit 0 GREEN, exit 1 RED, exit 2 PRECONDITION (the log file is missing or empty).
set -uo pipefail

log="${1:-}"
want="${2:-}"

verdict() { # verdict <STATE> <reason>
  printf 'VERDICT: %s (%s)\n' "$1" "$2"
  case "$1" in GREEN) exit 0 ;; PRECONDITION) exit 2 ;; *) exit 1 ;; esac
}

[ -n "$log" ] || verdict PRECONDITION "no log file given"
[ -s "$log" ] || verdict PRECONDITION "the log file is missing or empty: $log"

# The bench refusing on purpose is not a missing run; it is a run that said why it would not measure.
if grep -q '::error:: bench refused:' "$log"; then
  verdict RED "$(grep -m1 '::error:: bench refused:' "$log" | sed 's/^.*::error:: //')"
fi

stamp="$(grep -m1 'bench stamp build=' "$log" || true)"
[ -n "$stamp" ] || verdict RED "the bench never started: no 'bench stamp' line in $log"

build="$(printf '%s\n' "$stamp" | sed -n 's/.*build=\([^ ]*\).*/\1/p')"
declared="$(printf '%s\n' "$stamp" | sed -n 's/.*rows=\([0-9]*\).*/\1/p')"
entries="$(printf '%s\n' "$stamp" | sed -n 's/.*entries=\([0-9]*\).*/\1/p')"

[ "$build" != "unset" ] || verdict RED "the stamp says build=unset, so this log cannot name the APK it came from"
[ -n "$declared" ] || verdict RED "the stamp declares no row count: $stamp"
[ -n "$entries" ] || verdict RED "the stamp declares no entry count: $stamp"
[ "$entries" -ge 1 ] || verdict RED "the bench measured an empty view (entries=$entries)"
if [ -n "$want" ] && [ "$want" != "$declared" ]; then
  verdict RED "the harness expects $want rows and the build declares $declared"
fi

rows="$(grep -c 'bench row ' "$log" || true)"
done_line="$(grep -c 'bench done rows=' "$log" || true)"
[ "$done_line" -ge 1 ] || verdict RED "the bench started (build=$build) and never finished: no 'bench done' line"
[ "$rows" -eq "$declared" ] || verdict RED "declared $declared rows, found $rows - the run stopped partway"

grep 'bench row ' "$log"

verdict GREEN "build=$build entries=$entries rows=$rows/$declared"
