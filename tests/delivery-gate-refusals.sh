#!/bin/bash
# The delivery gate's refusal paths, run against a stubbed bench state.
#
# The gate in .github/workflows/masrofy.yml refuses to publish an APK unless the bench job for the same run
# concluded success. Its first version could not read that state at all - gh api --jq returned an empty string
# on the runner - and it waited fifteen minutes while the bench was already red. A refusal nobody has watched
# is a path we hope about, so each outcome is exercised here: empty, failure, skipped, success.
#
# SLEEP is the loop's wait between reads; the test sets it to 0. The case statement and the empty-read cutoff
# are the workflow's own, copied, and a change to one without the other is what this test is for.
set -uo pipefail
SLEEP=${SLEEP:-10}
fail=0

gate() { # stub
  local st="" i
  for i in $(seq 1 90); do
    st="$1"
    if [ -z "$st" ] && [ "$i" -gt 6 ]; then
      echo "::error::could not read the bench job's state after $i tries, so this APK is not a delivery"
      return 1
    fi
    case "$st" in
      *completed:success*) echo "bench on this tree: $st"; return 0;;
      *completed:failure*|*completed:cancelled*|*completed:timed_out*)
        echo "::error::the bench on this tree concluded $st, so this APK is not a delivery"; return 1;;
      *completed:skipped*)
        echo "::error::the bench was skipped for this run, so this APK is not a delivery: dispatch with build_ref set (a delivery) or bench=true"
        return 1;;
      "") echo "no bench job in this run yet ($i)"; sleep "$SLEEP";;
      *) echo "bench: $st ($i)"; sleep "$SLEEP";;
    esac
  done
  echo "::error::the bench on this tree never concluded, so this APK is not a delivery"
  return 1
}

check() { # name expected-status stub
  local out rc
  out=$(gate "$3" 2>&1); rc=$?
  if [ "$rc" != "$2" ]; then
    echo "FAIL $1: exit $rc, wanted $2"; echo "$out" | sed 's/^/    /'; fail=1; return
  fi
  echo "PASS $1 (exit $rc): $(printf '%s' "$out" | tail -1)"
}

check "a bench that failed refuses"        1 "completed:failure"
check "a bench that was cancelled refuses" 1 "completed:cancelled"
check "a bench that timed out refuses"     1 "completed:timed_out"
check "a skipped bench refuses"            1 "completed:skipped"
check "an unreadable state refuses"        1 ""
check "a bench that is still running waits" 1 "in_progress:"
check "a green bench publishes"            0 "completed:success"

[ "$fail" = "0" ] || { echo "delivery gate: FAILED"; exit 1; }
echo "delivery gate: 7 ran, expected 7, 0 failed"
