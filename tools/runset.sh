#!/bin/bash
# Run a list of test files, one `node --test` invocation each, and record what each one reported.
#
# Why this exists, in three parts, because each one was a real failure today:
#
# 1. A file that times out, exits non-zero or records no tests is NOT a pass. Under contention a run
#    gets killed and its log is empty, which in a chunked runner is indistinguishable from a file
#    that passed. The only way to tell a shard that ran nothing from a shard that passed is to
#    require the count, so a chunk is green only when every file in it recorded tests and none
#    failed.
# 2. `node --test` reports one test for a file that contains none, so a zero count cannot come from
#    an empty file: it comes from a killed run. That is why rc is its own verdict rather than
#    falling through as "zero tests".
# 3. The file name and the verdict are printed on every failure, and the per-file test count is
#    printed on success too. A runner that says "chunk not green" without naming the file has moved
#    the problem rather than solved it, and a file that permanently reports one test should be
#    visible as an oddity instead of invisible.
#
# Usage: tools/runset.sh START END LIST LEDGER
#   LIST    one test file path per line (relative to the repo root, or absolute)
#   LEDGER  append-only, one row per file: path, tests, pass, fail, rc, verdict
#   TMO     per-file timeout in seconds (default 70)
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT" || exit 2
LIST=${3:?usage: runset.sh START END LIST LEDGER}
LED=${4:?usage: runset.sh START END LIST LEDGER}
TMO=${TMO:-70}
bad=0
for i in $(seq "$1" "$2"); do
  f=$(sed -n "${i}p" "$LIST"); [ -z "$f" ] && continue
  log=/tmp/runsetlog_$(basename "$f" .test.js).log
  timeout "$TMO" node --test "$f" > "$log" 2>&1; rc=$?
  t=$(grep -E '^# tests [0-9]+' "$log" | awk '{print $3}'); p=$(grep -E '^# pass [0-9]+' "$log" | awk '{print $3}'); fa=$(grep -E '^# fail [0-9]+' "$log" | awk '{print $3}')
  verdict=ok
  if [ "$rc" = "124" ]; then verdict=TIMEOUT
  elif [ "${t:-0}" = "0" ] || [ -z "$t" ]; then verdict=NOTESTS
  elif [ "${fa:-0}" != "0" ]; then verdict=FAIL
  elif [ "$rc" != "0" ]; then verdict="RC$rc"; fi
  [ "$verdict" = ok ] || bad=$((bad+1))
  printf '%s\ttests=%s\tpass=%s\tfail=%s\trc=%s\t%s\n' "$f" "${t:-0}" "${p:-0}" "${fa:-?}" "$rc" "$verdict" >> "$LED"
  printf '%s\ttests=%s\t%s\n' "$f" "${t:-0}" "$verdict" >&2
done
if [ "$bad" -gt 0 ]; then echo "chunk $1-$2 NOT GREEN: $bad file(s) with no result, a timeout or a failure" >&2; exit 1; fi
echo "chunk $1-$2 green: every file recorded tests and none failed" >&2
