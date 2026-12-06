#!/bin/bash
# assert-stack.sh: fail unless every expected commit is in the range, by name.
#
#   tools/assert-stack.sh <base> <subjects-file>
#
# A count is not this check. A rebase that drops one commit and pulls in another keeps the count and
# passes rev-list, which is how a dropped commit survived a "successfully rebased" message until the
# log was read by hand. This walks the subjects in <base>..HEAD and fails, naming each one, if any
# expected subject is absent. Subjects are matched as a prefix so a later amend of the body does not
# turn the gate red for the wrong reason, and a subject that matches nothing is printed with what was
# looked for and what the range actually holds.
set -uo pipefail
base="${1:-}"
expected="${2:-}"
if [ -z "$base" ] || [ -z "$expected" ] || [ ! -f "$expected" ]; then
  echo "usage: tools/assert-stack.sh <base> <subjects-file>" >&2
  exit 2
fi
if ! git rev-parse --verify -q "$base^{commit}" >/dev/null; then
  echo "assert-stack: $base is not a commit in this repository" >&2
  exit 2
fi
actual=$(git log --format='%s' "$base"..HEAD)
total=$(printf '%s\n' "$actual" | grep -c . || true)
# A guard with nothing to check is worse than no guard: it prints "all expected commits present"
# and produces confidence instead of evidence. This check was written with an unsupported tail -r,
# which left the list at three comment lines, and it passed every time. So the list has to name
# every commit in the range it is checking, and an empty one refuses to run.
want_count=$(grep -vcE '^[[:space:]]*(#|$)' "$expected" || true)
if [ "${want_count:-0}" -eq 0 ]; then
  echo "assert-stack: $expected has no entries - a guard with nothing to check proves nothing" >&2
  exit 2
fi
if [ "$want_count" -lt "$total" ]; then
  echo "assert-stack: $expected lists $want_count commit(s) but $base..HEAD holds $total; the list must name every one or it is not checking them" >&2
  printf '%s\n' "$actual" | sed 's/^/  /' >&2
  exit 1
fi
missing=0
while IFS= read -r want || [ -n "$want" ]; do
  [ -z "$want" ] && continue
  case "$want" in \#*) continue ;; esac
  if ! printf '%s\n' "$actual" | grep -qF -- "$want"; then
    echo "MISSING: $want"
    missing=$((missing + 1))
  fi
done < "$expected"
if [ "$missing" -ne 0 ]; then
  echo "assert-stack: $missing expected commit(s) are not in $base..HEAD; the range holds $total:"
  printf '%s\n' "$actual" | sed 's/^/  /'
  exit 1
fi
echo "assert-stack: all expected commits present, $total commits in $base..HEAD"
