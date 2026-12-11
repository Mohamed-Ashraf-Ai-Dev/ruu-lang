#!/usr/bin/env bash
# Does a commit carry what it says it carries?
#
# Written after 3eae3df7: a message that described two fixes, a patch that missed its anchor, and a
# commit that carried one of them. Nothing noticed, because nothing compared the message to the diff,
# and a record that disagrees with its contents is worse than a missing record: it gets quoted later as
# if it were evidence.
#
# Two checks, because they catch different lies:
#   1. every path the message names must be in that commit's diff;
#   2. every path the caller says the commit was meant to change must be in it too. That one is the
#      stronger signal, because 3eae3df7's message described the fix without naming a file.
# A commit that changes no file at all fails both.
#
# usage: commit-claim-check.sh <rev> [path the commit was meant to change...]
set -u
rev=${1:?usage: commit-claim-check.sh <rev> [path...]}
shift
git rev-parse --verify "$rev^{commit}" >/dev/null 2>&1 || { echo "FAIL no such commit: $rev"; exit 1; }
msg=$(git log -1 --format=%B "$rev")
changed=$(git show --name-only --format= "$rev" | sed '/^$/d' | sort -u)
# The subject says what the commit does, so a path named there is a claim. A path named in the body is
# usually evidence - "this is the file 3eae3df7 failed to change" - so it is printed and not enforced.
subject=$(printf '%s\n' "$msg" | head -1)
body=$(printf '%s\n' "$msg" | tail -n +2)
pat='[A-Za-z0-9_.-]+/[A-Za-z0-9_./-]+\.(ruu|js|mjs|py|sh|md|c|h|yml|json)'
named=$(printf '%s\n' "$subject" | grep -oE "$pat" | sed 's/[.,;:)]*$//' || true)
mentioned=$(printf '%s\n' "$body" | grep -oE "$pat" | sed 's/[.,;:)]*$//' | sort -u || true)
claims=$(printf '%s\n%s\n' "$named" "$*" | tr ' ' '\n' | sed '/^$/d' | sort -u)
if [ -z "$changed" ]; then
  echo "FAIL $rev changes no file at all, so whatever its message says did not happen"
  exit 1
fi
if [ -z "$claims" ]; then
  echo "PASS $rev changes $(printf '%s\n' "$changed" | wc -l) file(s) and claims no path, so there is nothing to contradict"
  exit 0
fi
for m in $mentioned; do
  printf '%s\n' "$claims" | grep -qx -- "$m" || echo "  note    $m is named in the body, not claimed"
done
missing=0
for c in $claims; do
  if printf '%s\n' "$changed" | grep -qx -- "$c"; then
    echo "  ok      $c"
  else
    echo "  MISSING $c is claimed and not in this commit"
    missing=$((missing + 1))
  fi
done
if [ "$missing" != 0 ]; then
  echo "FAIL $rev claims $missing path(s) it does not change: the message and the commit disagree"
  echo "     the commit changes: $(printf '%s ' $changed)"
  exit 1
fi
echo "PASS $rev changes every path claimed for it ($(printf '%s\n' "$changed" | wc -l) file(s) changed)"
