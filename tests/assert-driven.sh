#!/bin/bash
# The driven-check's branches, driven through the real script.
#
# .github/ci/assert-driven.sh decides whether a run drove what its dispatch asked for. Every branch is
# exercised here, and the case that matters is the one that went green on 10 Dec: ab=true with
# apk_run_id and second_apk_run_id set and bench=true, which skipped the emulator job and finished
# success. That combination has to be refused here before it is trusted in the workflow.
#
# usage: bash tests/assert-driven.sh [path to assert-driven.sh]
#   one PASS line per case, closing with "N ran, expected N"; exit 1 if any case is wrong.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
SCRIPT=${1:-$HERE/../.github/ci/assert-driven.sh}
[ -f "$SCRIPT" ] || { echo "::error::no assert-driven.sh at $SCRIPT"; exit 1; }

ran=0
failed=0
pass() { ran=$((ran + 1)); echo "PASS $1"; }
fail() { ran=$((ran + 1)); failed=$((failed + 1)); echo "FAIL $1"; }

# case NAME EXPECT(ok|refuse) PATTERN ENV...
case_() {
  local name=$1 expect=$2 pattern=$3
  shift 3
  local out rc
  out=$(env "$@" bash "$SCRIPT" 2>&1)
  rc=$?
  if [ "$expect" = "ok" ]; then
    if [ $rc -eq 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name"
    else
      fail "$name: expected a pass matching [$pattern], got rc=$rc: $(printf '%s' "$out" | tail -1)"
    fi
  else
    if [ $rc -ne 0 ] && printf '%s' "$out" | grep -q "$pattern"; then
      pass "$name (refused: $(printf '%s' "$out" | grep -o '::error::.*' | head -1 | cut -c1-80))"
    else
      fail "$name: expected a refusal matching [$pattern], got rc=$rc: $(printf '%s' "$out" | tail -1)"
    fi
  fi
}

# 1. THE ONE THAT WENT GREEN WITH NOTHING DRIVEN: ab plus both apk run ids plus bench=true.
case_ "ab with the bench flag, emulator skipped, is refused" refuse 'asked to drive .*ab.*apk_run_id' \
  EMU=skipped BENCH=true AB=true APK_RUN=48602515991 SECOND_APK_RUN=48557616283

# 2. the same without the bench flag: the emulator ran, and that is a pass.
case_ "ab with the emulator run is accepted" ok 'the emulator job ran and succeeded' \
  EMU=success BENCH=false AB=true APK_RUN=48602515991 SECOND_APK_RUN=48557616283

# 3. a bench-only dispatch: the emulator was not asked for, so its being skipped is the pass.
case_ "a bench-only dispatch is accepted with the emulator skipped" ok 'bench-only dispatch' \
  EMU=skipped BENCH=true

# 4. a probe asked for and the emulator skipped.
case_ "probe with the emulator skipped is refused" refuse 'asked to drive .*probe' \
  EMU=skipped BENCH=true PROBE=true

# 5. nothing asked for and the emulator skipped anyway.
case_ "nothing asked for and the emulator skipped is refused" refuse 'the run drove nothing' \
  EMU=skipped BENCH=false

# 6. an empty read: the gate that could not see what it gated.
case_ "an empty emulator result is refused" refuse 'result is empty' \
  EMU=

# 7. a status this check does not know.
case_ "an unrecognised emulator result is refused" refuse 'does not recognise' \
  EMU=queued

# 8. the emulator failed.
case_ "a failed emulator job is refused" refuse 'ended \[failure\]' \
  EMU=failure BENCH=false

echo
echo "assert-driven: $ran ran, expected 8, $failed failed"
[ "$failed" -eq 0 ] || exit 1
