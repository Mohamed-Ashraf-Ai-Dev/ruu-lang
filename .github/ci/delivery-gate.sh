#!/bin/bash
# The gate that decides whether an APK built by this run may be published: it reads the frame bench job's
# state for the run, and passes only if that bench concluded success and printed a PASS verdict for this head.
#
# It has been blind four times, each for a different reason, and the fourth one names the rule:
#   1. gh api --jq printed nothing on the runner, and the loop waited fifteen minutes with the bench red.
#   2. the read went through gh run view, but the jq interpolation was written with a doubled backslash, so
#      jq printed the expression instead of the status. No case matched, and the unmatched state took the
#      sleep branch: an unparseable answer became patience.
#   3. THE RULE, not another bug report: a parser that returns garbage must FAIL, not fall through. The
#      states this gate knows are named below; anything else exits non-zero at once and prints what it read
#      next to the program that produced it. A gate that does not recognise the state it is looking at has
#      learned nothing, and waiting is the one response that turns "I cannot read this" into "I am still
#      checking" - which is how fifteen minutes of patience replaced an error, twice.
#   4. run 48682863759: gh refuses to print a body carrying terminal escape sequences unless asked, and the
#      bench log carries them, so the verdict read came back empty and was reported as a bad verdict. The
#      gate blamed the bench for its own blind read - the dangerous direction, because a gate that reports
#      the right thing red teaches everyone to widen the tolerance.
#
# THE READS, enumerated, with what each one returns when it fails. This list is the contract, and
# tests/delivery-gate-jq.sh drives a case for every line of it:
#
#   R1  gh run view --json jobs --jq <prog>          the bench job's state
#         fails      -> empty string; the "" branch retries six times, then refuses and prints gh's words
#         garbage    -> a state no case knows; refused at once, printing the jq program that produced it
#   R2  gh run view --json jobs --jq ...databaseId   the bench job's id
#         fails/empty/garbage -> refused at once, naming what the id read
#   R3  gh api .../jobs/<id>/logs                    the bench job's log
#         fails      -> empty log; refused, naming the read and printing gh's words, not the bench
#         empty      -> same refusal; a green job whose log is empty is not a verdict
#   R4  grep -o 'bench-verdict ... role=require'     the verdict line in that log
#         no match   -> empty; refused, naming that the log was read and carried no verdict line
#         role=skip  -> a verdict that is not PASS; refused as a skipped bench, not a benched tree
#   R5  head -c 400 <stderr>, wc -l <log>            the evidence quoted in a refusal
#         fails      -> prints nothing, and the refusal still happens: evidence never decides the verdict
#
# The rule for every one of them: a read that produced nothing is reported as a failed read, in the words
# of the program that failed, and never as a fact about the bench.
#
# The cost of the blind wait, measured rather than described: run 48585098870's gate step ran from
# 2026-12-10T16:00:38Z to 16:17:10Z, sixteen and a half minutes, with the bench job already concluded
# success, and refused at the end instead of publishing. That is a quarter of an hour of silence that
# produced nothing, which is what these rules are for.
#
# FIVE: "NEVER CONCLUDED" WAS A VERDICT ABOUT THE APK AND IT WAS NOT ONE. Run 52575743069, 29 December:
# the bench job was created at 17:32:24 and did not START until 18:32:50 - sixty minutes in the queue,
# with the runner pool saturated - and then concluded success in three minutes ten seconds. This gate
# polled for fifteen minutes, gave up while the bench was still QUEUED, and said "the bench on this tree
# never concluded, so this APK is not a delivery". The APK was the delivered APK (its sha256 matched) and
# the bench was green. What the gate had actually measured was QUEUE TIME, and it reported it as a
# property of the artifact.
#
# The outcome is now three states, and the budget is unchanged on purpose:
#   THE WAIT     fifteen minutes, which is the same window as before. It is NOT widened, because this gate
#                runs INSIDE the emulator job and that job's own timeout is the real ceiling: a gate that
#                waits longer than its job can live turns a NOT MEASURED into a timed-out job, which reads
#                as a failure of the run rather than of the pool.
#   THE MESSAGE  it names which phase it was in. A bench still QUEUED has not been given a runner: that is
#                queue time. A bench IN PROGRESS started and did not finish: that is the bench. The two are
#                different facts and the old single sentence flattened them into one verdict about the APK.
#   EXIT 3       DID NOT MEASURE, for either phase. The artifact's delivery status is unknown, which is a
#                different sentence from "not a delivery", and the caller reports it as a third state.
#
# Usage: delivery-gate.sh <run id> <owner/repo> [tries]
set -uo pipefail
run=${1:?usage: delivery-gate.sh <run id> <owner/repo> [tries]}
repo=${2:?usage: delivery-gate.sh <run id> <owner/repo> [tries]}
tries=${3:-90}
# How long to wait between polls. A test drives this to zero so a case that exercises the retry path
# does not spend a minute in sleep to reach a refusal it already knows the answer to.
nap=${GATE_SLEEP:-10}
prog='[.jobs[] | select(.name | test("frame bench")) | "\(.status):\(.conclusion)"] | join(",")'
tmpd=$(mktemp -d)
trap 'rm -rf "$tmpd"' EXIT
i=0
last=""
started_poll=0
while [ "$i" -lt "$tries" ]; do
  i=$((i + 1))
  # R1. The read is separate from the judgement: what it said on stderr is kept for the refusal.
  st=$(gh run view "$run" --repo "$repo" --json jobs --jq "$prog" 2>"$tmpd/state.err" || true)
  case "$st" in
    completed:success)
      # A green bench job is not the same thing as a bench that produced its numbers: the job also runs
      # the comparison tree, which is allowed to skip, and a step that skips is green. So the gate reads
      # the verdict the head's own run printed - "bench-verdict <label> role=require state=PASS" - and
      # accepts only PASS. A verdict it cannot find or cannot parse is a refusal, on the rule above.
      # R2. The bench job's id, so its log can be read.
      jid=$(gh run view "$run" --repo "$repo" --json jobs --jq '[.jobs[] | select(.name | test("frame bench"))][0].databaseId' 2>"$tmpd/jid.err" || true)
      case "$jid" in
        ""|null|*[!0-9]*)
          echo "::error::the bench job is green but its job id reads [$jid], so its verdict cannot be read and this APK is not a delivery"
          echo "the read said: $(head -c 400 "$tmpd/jid.err" 2>/dev/null | tr '\n' ' ')"
          exit 1;;
      esac
      # R3. The log. gh refuses a body with terminal escape sequences unless it is asked for it, and the
      # bench job's log carries them: the workflow echoes each step's run block, colour codes included.
      if ! gh api --allow-escape-sequences "repos/$repo/actions/jobs/$jid/logs" > "$tmpd/log" 2> "$tmpd/log.err"; then
        # An older gh has no such flag. The plain read is tried once; if it also produces nothing, the
        # gate reports the read as failed rather than as a verdict it did not like.
        gh api "repos/$repo/actions/jobs/$jid/logs" > "$tmpd/log" 2> "$tmpd/log.err" || true
      fi
      if [ ! -s "$tmpd/log" ]; then
        echo "::error::the bench job $jid is green but its log could not be read, so its verdict cannot be read and this APK is not a delivery - this is the gate's read failing, not the bench failing"
        echo "the read said: $(head -c 400 "$tmpd/log.err" 2>/dev/null | tr '\n' ' ')"
        exit 1
      fi
      # R4. The verdict line inside that log.
      verdict=$(grep -o 'bench-verdict [^ ]* role=[a-z]* state=[A-Z]*' "$tmpd/log" | grep 'role=require' | tail -1 || true)
      if [ -z "$verdict" ]; then
        echo "::error::the bench job $jid is green and its log was read ($(wc -l < "$tmpd/log") lines) but carries no 'bench-verdict ... role=require' line, so this APK is not a delivery"
        exit 1
      fi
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
      last="$st"
      case "$st" in
        in_progress:*) : ;;
        *) started_poll=$i;;
      esac
      echo "bench: $st ($i)"
      sleep "$nap";;
    "")
      if [ "$i" -gt 6 ]; then
        echo "::error::could not read the bench job's state after $i tries, so this APK is not a delivery"
        echo "the read said: $(head -c 400 "$tmpd/state.err" 2>/dev/null | tr '\n' ' ')"
        exit 1
      fi
      echo "no bench job in this run yet ($i)"
      sleep "$nap";;
    *)
      echo "::error::the bench job's state reads [$st], which is not a state this gate knows, so this APK is not a delivery"
      echo "the program that produced it: $prog"
      exit 1;;
  esac
done
# EXHAUSTED, AND WHICH PHASE IT EXHAUSTED IN DECIDES WHAT THE SENTENCE IS.
case "$last" in
  in_progress:*)
    echo "::error::the bench job started and did not conclude inside this gate's budget, so this run measured NOTHING about the APK's delivery status - that is NOT MEASURED, not a verdict on the artifact. The bench was running the whole time; a bench that started and did not finish is the bench's own problem and its last step is in its log."
    echo "::warning::delivery status: NOT MEASURED - the bench started (last state $last) and had not concluded when this gate's window closed"
    exit 3;;
  queued:*|requested:*|waiting:*|pending:*|"")
    echo "::error::the bench job never STARTED inside this gate's budget (last state ${last:-unreadable}), so this run measured NOTHING about the APK's delivery status - that is NOT MEASURED, not a verdict on the artifact. A bench waiting for a runner is queue time, and queue time is not a property of the APK. Measured on 29 December: the bench waited sixty minutes for a runner in run 52575743069 and then concluded success in three minutes ten seconds."
    echo "::warning::delivery status: NOT MEASURED - the bench was ${last:-never read} when this gate's window closed, which is queue time"
    exit 3;;
  *)
    echo "::error::the bench on this tree never concluded (last state $last), so this APK's delivery status is NOT MEASURED"
    exit 3;;
esac
