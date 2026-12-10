#!/bin/bash
# The gate that decides whether an APK built by this run may be published: it reads the frame bench job's
# state for the run, and passes only if that bench concluded success.
#
# It has been blind three times, each for a different reason, and the third one names the rule:
#   1. gh api --jq printed nothing on the runner, and the loop waited fifteen minutes with the bench red.
#   2. the read went through gh run view, but the jq interpolation was written with a doubled backslash, so
#      jq printed the expression instead of the status. No case matched, and the unmatched state took the
#      sleep branch: an unparseable answer became patience.
#   3. THE RULE, not another bug report: a parser that returns garbage must FAIL, not fall through. The
#      states this gate knows are named below; anything else exits non-zero at once and prints what it read
#      next to the program that produced it. A gate that does not recognise the state it is looking at has
#      learned nothing, and waiting is the one response that turns "I cannot read this" into "I am still
#      checking" - which is how fifteen minutes of patience replaced an error, twice.
#
# The cost of the blind wait, measured rather than described: run 48585098870's gate step ran from
# 2026-12-10T16:00:38Z to 16:17:10Z, sixteen and a half minutes, with the bench job already concluded
# success, and refused at the end instead of publishing. That is a quarter of an hour of silence that
# produced nothing, which is what these rules are for.
#
# Usage: delivery-gate.sh <run id> <owner/repo> [tries]
set -uo pipefail
run=${1:?usage: delivery-gate.sh <run id> <owner/repo> [tries]}
repo=${2:?usage: delivery-gate.sh <run id> <owner/repo> [tries]}
tries=${3:-90}
prog='[.jobs[] | select(.name | test("frame bench")) | "\(.status):\(.conclusion)"] | join(",")'
i=0
while [ "$i" -lt "$tries" ]; do
  i=$((i + 1))
  st=$(gh run view "$run" --repo "$repo" --json jobs --jq "$prog" 2>/dev/null || true)
  case "$st" in
    completed:success)
      # A green bench job is not the same thing as a bench that produced its numbers: the job also runs
      # the comparison tree, which is allowed to skip, and a step that skips is green. So the gate reads
      # the verdict the head's own run printed - "bench-verdict <label> role=require state=PASS" - and
      # accepts only PASS. A verdict it cannot find or cannot parse is a refusal, on the rule above.
      jid=$(gh run view "$run" --repo "$repo" --json jobs --jq '[.jobs[] | select(.name | test("frame bench"))][0].databaseId' 2>/dev/null || true)
      case "$jid" in
        ""|null|*[!0-9]*) echo "::error::the bench job is green but its job id reads [$jid], so its verdict cannot be read and this APK is not a delivery"; exit 1;;
      esac
      verdict=$(gh api "repos/$repo/actions/jobs/$jid/logs" 2>/dev/null | grep -o 'bench-verdict [^ ]* role=[a-z]* state=[A-Z]*' | grep 'role=require' | tail -1 || true)
      case "$verdict" in
        *state=PASS)
          echo "bench on this tree: $st, and the head's own report reads [$verdict]"
          exit 0;;
        *)
          echo "::error::the bench job is green but the head's own report reads [$verdict], not role=require state=PASS, so this APK is not a delivery - a skipped or missing bench cannot stand as a benched tree"
          exit 1;;
      esac;;
    completed:failure|completed:cancelled|completed:timed_out)
      echo "::error::the bench on this tree concluded $st, so this APK is not a delivery"
      exit 1;;
    completed:skipped)
      echo "::error::the bench was skipped for this run, so this APK is not a delivery: dispatch with build_ref set (a delivery) or bench=true"
      exit 1;;
    queued:*|in_progress:*|requested:*|waiting:*|pending:*)
      echo "bench: $st ($i)"
      sleep 10;;
    "")
      if [ "$i" -gt 6 ]; then
        echo "::error::could not read the bench job's state after $i tries, so this APK is not a delivery"
        exit 1
      fi
      echo "no bench job in this run yet ($i)"
      sleep 10;;
    *)
      echo "::error::the bench job's state reads [$st], which is not a state this gate knows, so this APK is not a delivery"
      echo "the program that produced it: $prog"
      exit 1;;
  esac
done
echo "::error::the bench on this tree never concluded, so this APK is not a delivery"
exit 1
