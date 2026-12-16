#!/bin/bash
# nightly-verdict: say what a differential run's exit code MEANS, or say that nothing was measured.
#
# The failure this exists for: `node tools/indep/run.mjs` was missing from the tree, so every
# scheduled run of nightly-differential.yml died at "Cannot find module" with exit 1 - and the job's
# mapper turned exit 1 into "a finding: a divergence, a build failure, a hang, non-determinism or an
# invalid program". A workflow that could not start a single program read, in the one place anyone
# looks, as a compiler that produced wrong code. That is worse than a plain red: a person acts on it.
#
# The rule this enforces, in three parts:
#
#   1. A harness that will not load is a WORKFLOW ERROR and never a finding, and the message names
#      the file that is missing.
#   2. Only a run that actually executed programs may report a divergence, a build failure, a hang,
#      non-determinism or an invalid program. The evidence is the harness's own run summary line,
#      "N programs (seeds A..B) x backends ...", which it prints after the corpus has run.
#   3. The line says which of the two it is, so the category is readable without opening the run.
#
# usage: tools/nightly-verdict.sh <log> <exit-code>
# exits: 0 clean · 1 A FINDING · 2 the harness (shortfall/stale-known/dropped unit) · 3 WORKFLOW ERROR
set -uo pipefail

log=${1:?usage: nightly-verdict.sh <log> <exit-code>}
rc=${2:?usage: nightly-verdict.sh <log> <exit-code>}

if [ ! -f "$log" ]; then
  echo "::error::WORKFLOW ERROR, not a finding: the run wrote no log at $log, so nothing was measured."
  exit 3
fi

# 1. The harness did not load. Node names the module; quote its line rather than paraphrasing it.
if grep -q "Cannot find module" "$log"; then
  missing=$(grep -o "Cannot find module '[^']*'" "$log" | head -1)
  echo "::error::WORKFLOW ERROR, not a finding: the harness would not load - ${missing:-a module was missing}. No program was executed, so there is nothing to report about the compiler. Fix the workflow or land the harness."
  exit 3
fi

# 2. Evidence that a corpus actually ran. Without it an exit code means nothing about the compiler,
# whatever the code is.
summary=$(grep -E '^[0-9]+ programs \(seeds ' "$log" | tail -1)
if [ -z "$summary" ]; then
  echo "::error::WORKFLOW ERROR, not a finding: the harness produced no run summary (\"N programs (seeds ...)\"), so it did not execute a corpus. Exit $rc is a fact about the runner, not about the compiler."
  exit 3
fi

# 3. The code, now that it is known to be a fact about a run that happened.
case "$rc" in
  0)
    echo "no finding: $summary - every program agreed across the backends."
    exit 0
    ;;
  1)
    echo "::error::A FINDING ($summary): a divergence, a build failure, a hang, non-determinism or an invalid program. The FINDING lines above name the backend, the seed and both values."
    exit 1
    ;;
  2)
    echo "::error::THE HARNESS, not the compiler ($summary): a coverage SHORTFALL, a STALE-KNOWN entry, or a unit dropped while generating. Read the SHORTFALL or STALE-KNOWN line."
    exit 2
    ;;
  *)
    echo "::error::THE RUNNER DID NOT FINISH ($summary): exit $rc. Neither a finding nor a clean run."
    exit "$rc"
    ;;
esac
