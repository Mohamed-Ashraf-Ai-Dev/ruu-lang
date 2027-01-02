#!/bin/bash
# ci-notice.sh - the one place a device measurement becomes an annotation.
#
# WHY A SHARED FILE AND NOT A COPY IN EACH CALLER. Two workflows publish device numbers: the battery
# (tools/ci-device-run.sh) and the single stages (tools/emu.sh, of which the arabic stage is the one
# with numbers). They were about to grow two copies of the same filter, and a filter that exists
# twice is a filter that will disagree with itself: the battery's pattern was already widened once
# because the bridge suite's "155 assertions, 2 failed, ..." summary matched nothing, and the arabic
# stage's lines are a third shape again. One file, sourced by both.
#
# Sourced, not executed:  . "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ci-notice.sh"
#
# These are annotations, not assertions. A number here is what a lane without a token can read; the
# verdicts stay where they are.

# THE BATTERY'S CONVENTION: an uppercase label (COMPARE, TAP, ROTATION, HIDDEN, DOWN, UP), a kit_
# bench line, a result line, or an assertion summary. A digit has to survive after the timestamp is
# stripped, so "kit_bench ready" (the program loaded, not how fast) is not published as a number.
# PASS, FAIL, SKIP and UNPROVEN are excluded: they are verdicts, and there are hundreds of them.
CI_NOTICE_MEASURE_RE='^([0-9]{2}:[0-9]{2}:[0-9]{2} )?([A-Z][A-Z0-9_]{2,}[ :]|kit_[a-z_]+ |== result:|[0-9]+ assertions, )'

# THE SINGLE STAGES' CONVENTION: a lowercase key followed by its value, which is what
# examples/android-arabic prints - shaped_checksum 123, ayah_ink_lo 60 ayah_ink_hi 95,
# ayah_scan_span_px 34. The underscore is required, so an ordinary word of prose is not a
# measurement and the filter does not fill up with sentences.
CI_NOTICE_KEYED_RE='^([0-9]{2}:[0-9]{2}:[0-9]{2} )?[a-z][a-z0-9]*_[a-z0-9_]+ '

# notice_lines <log> [max] [regex]: one log's measurement lines, each prefixed with the log's name,
# separated by "|" so notice_emit can turn them back into " ; ". Empty when the log is missing or has
# no such lines - the caller decides whether that absence is worth a warning.
notice_lines() {
  local log=$1 max=${2:-6} re=${3:-$CI_NOTICE_MEASURE_RE} name
  [ -f "$log" ] || return 0
  name=$(basename "$log" .log)
  grep -aE "$re" "$log" 2>/dev/null \
    | grep -avE '^([0-9]{2}:[0-9]{2}:[0-9]{2} )?(PASS|FAIL|SKIP|UNPROVEN)\b' \
    | awk '{ p = $0; sub(/^[0-9][0-9]:[0-9][0-9]:[0-9][0-9] /, "", p); if (p ~ /[0-9]/) print }' \
    | head -"$max" \
    | sed "s/^/$name: /" | tr '\n' '|'
}

# notice_counts <scripts> <checks> <pass> <fail> <skip> <unproven> [unproven rows]: the counts line,
# in the same words the verdict uses, so a reader comparing the annotation with the verdict sees the
# same numbers rather than two spellings of them.
notice_counts() {
  printf 'scripts=%s checks=%s pass=%s fail=%s skip=%s unproven=%s' "$1" "$2" "$3" "$4" "$5" "$6"
  [ -n "${7:-}" ] && printf ' unproven_rows:%s' "$(printf '%s' "$7" | sed 's/^ *//' | cut -c1-400)"
}

# notice_emit <title> <body>: the annotation itself. "|" becomes " ; " so a line that contained one
# cannot split the notice, and a trailing "|" is dropped.
notice_emit() {
  printf '::notice title=%s::%s\n' "$1" "$(printf '%s' "${2:-}" | sed 's/|$//; s/|/ ; /g')"
}
