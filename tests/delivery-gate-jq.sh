#!/bin/bash
# The delivery gate's read, tested as a program and not as a stub.
#
# The gate has now been blind twice for two different reasons. The first version called the API through
# gh api --jq, printed nothing on the runner, and sat in its own loop for fifteen minutes with the bench
# already red. The second version read through gh run view but wrote the jq interpolation with a doubled
# backslash, so jq printed the expression itself - literally \(.status):\(.conclusion) - instead of the
# status, no case in the gate matched, and it waited blind again. A stubbed gh in a test cannot catch
# that, because the defect is in the program the gate hands to jq. So this test lifts the jq program out
# of the workflow file and runs it on payloads whose answers are known.
#
# Usage: delivery-gate-jq.sh <workflow.yml>
set -uo pipefail

wf=${1:?usage: delivery-gate-jq.sh <workflow.yml>}
[ -f "$wf" ] || { echo "::error::no workflow at $wf"; exit 1; }

line=$(grep -- '--jq' "$wf" | grep 'join(",")' | head -1)
[ -n "$line" ] || { echo "::error::the gate's jq program is not in $wf, so nothing here can test it"; exit 1; }
prog=$(printf '%s' "$line" | sed -e "s/.*--jq '//" -e "s/' .*//")
[ -n "$prog" ] || { echo "::error::could not read the gate's jq program out of $wf"; exit 1; }
echo "gate jq program: $prog"

green='{"jobs":[{"name":"frame bench, this head and 0855e36","status":"completed","conclusion":"success"},{"name":"emulator","status":"in_progress","conclusion":null}]}'
red='{"jobs":[{"name":"frame bench, this head and 0855e36","status":"completed","conclusion":"failure"}]}'
none='{"jobs":[{"name":"emulator","status":"in_progress","conclusion":null}]}'

ran=0; want=0; failed=0

check() { # name, payload, expected
  local name=$1 payload=$2 expect=$3 got
  want=$((want + 1))
  got=$(printf '%s' "$payload" | jq -r "$prog" 2>&1)
  ran=$((ran + 1))
  if [ "$got" = "$expect" ]; then
    echo "PASS gate-read $name -> [$got]"
  else
    echo "FAIL gate-read $name -> [$got], expected [$expect]"
    failed=$((failed + 1))
  fi
  # The doubled-backslash defect has a signature: the output is the expression, not a status.
  case "$got" in
    *'\('*|*'\\)'*) echo "FAIL gate-read $name printed the jq expression instead of a status: [$got]"; failed=$((failed + 1));;
  esac
}

check green "$green" 'completed:success'
check red "$red" 'completed:failure'
check absent "$none" ''

echo "delivery gate read: $ran ran, expected $want, $failed failed"
[ "$failed" = "0" ] || exit 1
