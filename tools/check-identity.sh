#!/bin/sh
# check-identity.sh - keep an agent identity out of this repository's history.
#
# The rule: a commit that is about to reach the remote is authored and committed by
# Ruu <dev@ruu.local> or by his own GitHub account. A lane sandbox's git default is an agent
# identity, and that default has reached this repository before, so this is a check rather than
# something everyone remembers.
#
# Two modes, and they mean different things:
#
#   gate (what CI runs)   tools/check-identity.sh <base>..<head>
#                         Every commit in the range must match. Exit 1 on the first batch that
#                         does not, so a lane cannot push an agent identity unnoticed.
#
#   report (history)      tools/check-identity.sh --report [<rev>...]
#                         Counts what is already in history and never fails. Old commits are not a
#                         build failure: a gate that goes red because of something from last week is
#                         a gate everyone learns to ignore. Default rev is origin/main.
#
# Options: --count prints only the summary line. Exit: 0 ok/report, 1 gate failure, 2 empty range.
set -eu

author_ok() {
  case "$1" in
    "Ruu <dev@ruu.local>") return 0 ;;
    *"<255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com>") return 0 ;;
    *"<Mohamed-Ashraf-Ai-Dev@users.noreply.github.com>") return 0 ;;
    *"<mohamedashrafaidev@gmail.com>") return 0 ;;
  esac
  return 1
}

committer_ok() {
  author_ok "$1" && return 0
  case "$1" in
    "GitHub <noreply@github.com>") return 0 ;;
  esac
  return 1
}

mode=gate
count_only=0
report=0
args=""
for a in "$@"; do
  case "$a" in
    --report) report=1 ;;
    --count) count_only=1 ;;
    *) args="$args $a" ;;
  esac
done
[ "$report" -eq 1 ] && mode=report
# shellcheck disable=SC2086
if [ -n "$args" ]; then
  revs=$(git rev-list $args)
elif [ "$report" -eq 1 ]; then
  revs=$(git rev-list origin/main)
else
  echo "usage: tools/check-identity.sh <base>..<head>   (gate)   |   --report [<rev>]   (history)" >&2
  exit 2
fi
if [ -z "$revs" ]; then
  echo "check-identity: no commits to check (empty revision list)" >&2
  exit 2
fi

bad=0
total=0
pairs=$(mktemp)
trap 'rm -f "$pairs"' EXIT
for r in $revs; do
  total=$((total + 1))
  line=$(git log -1 --format='%an <%ae>|%cn <%ce>|%h|%aI|%s' "$r")
  a=${line%%|*}; rest=${line#*|}; c=${rest%%|*}; rest=${rest#*|}
  h=${rest%%|*}; rest=${rest#*|}; d=${rest%%|*}; s=${rest#*|}
  why=""
  author_ok "$a" || why="author $a"
  if ! committer_ok "$c"; then
    if [ -n "$why" ]; then why="$why, committer $c"; else why="committer $c"; fi
  fi
  if [ -n "$why" ]; then
    bad=$((bad + 1))
    printf '%s\t%s\t%s\n' "$a|$c" "$d" "$h" >> "$pairs"
    [ "$count_only" -eq 1 ] || echo "  $h $why  | $s"
  fi
done

if [ "$mode" = report ] && [ "$count_only" -eq 0 ] && [ "$bad" -gt 0 ]; then
  echo ""
  echo "  distinct identities, by commit count:"
  cut -f1 "$pairs" | sort | uniq -c | sort -rn | sed 's/^/    /'
  echo ""
  # awk with an explicit tab separator: sort's default field splitting and the date format both
  # bit me here once, and a report that names the wrong earliest commit is worse than none.
  awk -F'\t' 'NR==1{lo=$2; hi=$2; loh=$3; hih=$3}
              {if ($2 < lo) {lo=$2; loh=$3} if ($2 > hi) {hi=$2; hih=$3}}
              END{printf "  earliest: %s %s\n  latest:   %s %s\n", loh, lo, hih, hi}' "$pairs"
fi

if [ "$mode" = report ]; then
  echo "check-identity: report over history - $total commits checked, $bad with an identity that is not Ruu <dev@ruu.local> or his own account (not a build failure)"
  exit 0
fi
echo "check-identity: gate - $total commits checked, $bad not authored and committed by Ruu <dev@ruu.local> or his own account"
[ "$bad" -eq 0 ]
