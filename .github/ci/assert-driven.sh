#!/bin/bash
# Did this run drive what its dispatch asked it to drive?
#
# A workflow run reports success when every job it ran succeeded. That is not the same statement as the
# run having done the work, and on 10 Dec the difference was real: run 48605405584 was dispatched with
# ab=true, apk_run_id and second_apk_run_id set, and bench=true to satisfy the end-of-run gate. The
# emulator job's own condition is `if: inputs.bench != 'true'`, so the bench flag switched off the job
# that drives the APKs, every job that did run succeeded, and the run finished GREEN having driven
# nothing. A status whose relationship to what it reports is broken is worse than no status, so this
# reads the emulator job's own result and refuses the run when it was skipped while the dispatch asked
# for something to be driven.
#
# Inputs, all from the environment, all set by the workflow from the dispatch inputs:
#   EMU            needs.emulator.result: success, failure, cancelled or skipped
#   BENCH          inputs.bench
#   AB             inputs.ab
#   APK_RUN        inputs.apk_run_id
#   SECOND_APK_RUN inputs.second_apk_run_id
#   PROBE, LIFECYCLE, INSETS, STALE, CONTROL   the other inputs that need the emulator
#
# tests/assert-driven.sh drives every branch of this file, including the exact combination that went
# green with nothing driven, and has to see it refuse.
set -uo pipefail

emu=${EMU:-}
bench=${BENCH:-}
ab=${AB:-}
apk_run=${APK_RUN:-}
second=${SECOND_APK_RUN:-}
probe=${PROBE:-}
lifecycle=${LIFECYCLE:-}
insets=${INSETS:-}
stale=${STALE:-}
control=${CONTROL:-}

asked=""
[ "$ab" = "true" ] && asked="$asked ab"
[ -n "$apk_run" ] && asked="$asked apk_run_id=$apk_run"
[ -n "$second" ] && asked="$asked second_apk_run_id=$second"
[ "$probe" = "true" ] && asked="$asked probe"
[ "$lifecycle" = "true" ] && asked="$asked lifecycle"
[ "$insets" = "true" ] && asked="$asked insets"
[ "$stale" = "true" ] && asked="$asked stale"
[ "$control" = "true" ] && asked="$asked control"
asked=${asked# }

echo "emulator job: [${emu:-<empty>}]  bench: [${bench:-<empty>}]  asked to drive: [${asked:-nothing}]"

if [ -z "$emu" ]; then
  echo "::error::the emulator job's result is empty, so this run cannot say whether it drove anything; an empty read is a refusal, not a pass"
  exit 1
fi

case "$emu" in
  success)
    echo "PASS assert-driven: the emulator job ran and succeeded, and the run drove what it asked for"
    exit 0
    ;;
  skipped)
    if [ -n "$asked" ]; then
      echo "::error::this dispatch asked to drive [$asked] and the emulator job was skipped, so the run did nothing and its success means nothing"
      exit 1
    fi
    if [ "$bench" = "true" ]; then
      echo "PASS assert-driven: a bench-only dispatch, the emulator was not asked to run and did not"
      exit 0
    fi
    echo "::error::no driving input was set and bench was not the reason, yet the emulator job was skipped: the run drove nothing"
    exit 1
    ;;
  failure|cancelled)
    echo "::error::the emulator job ended [$emu] - this red is that job's status, not an independent finding"
    exit 1
    ;;
  *)
    echo "::error::the emulator job's result is [$emu], which this check does not recognise; an unreadable status refuses"
    exit 1
    ;;
esac
