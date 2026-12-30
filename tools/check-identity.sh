#!/bin/sh
# THE IDENTITY IS CHECKED, NOT REMEMBERED - locally, before the push, instead of only in CI.
#
# ci.yml:312-338 already fails a pull request whose commits do not carry
# "Mohamed Ashraf <255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com>" in BOTH the author and
# the committer column. That check is correct and it runs too late to be useful: it fires after the
# push, after the run is queued, and on a fifty-minute gate that then cannot land. Twice now the
# rule has been "remembered" and lost - once to a placeholder identity on a lane bundle, once to
# `-c user.name/-c user.email` typed onto a commit command, which beats every config in the
# repository and leaves `git config user.email` reading correctly the whole time.
#
# So this is the same check, one step earlier, on the commits themselves:
#
#   tools/check-identity.sh origin/main..HEAD
#
# It exits 0 when every commit in the range carries the address on both columns, 1 when any does
# not (naming each one), and 2 on a bad invocation. It prints the identity git would USE right now
# and where each value comes from, so when it fails the output names the override rather than the
# symptom.
#
# The address is written here and in ci.yml:320. Two homes is a drift risk, and it is taken because
# the CI job reads commits through the API (a pull_request checkout is depth 1 and holds only the
# merge commit), so it cannot call this script. Change one, change the other: the test beside this
# file (tests/check_identity.test.js) pins the pair by reading ci.yml and failing if they disagree.
set -eu

want='255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com'

if [ "$#" -ne 1 ]; then
  echo "usage: tools/check-identity.sh <base>..<head>   (e.g. origin/main..HEAD)" >&2
  exit 2
fi
range=$1
case $range in
  *..*) ;;
  *) echo "check-identity: '$range' is not a range; expected <base>..<head>" >&2; exit 2 ;;
esac

base=${range%%..*}
head=${range#*..}
: "${head:=HEAD}"
git rev-parse --verify --quiet "$base^{commit}" >/dev/null || {
  echo "check-identity: base '$base' is not a commit in this repository" >&2
  exit 2
}
git rev-parse --verify --quiet "$head^{commit}" >/dev/null || {
  echo "check-identity: head '$head' is not a commit in this repository" >&2
  exit 2
}

# WHAT WOULD A COMMIT GET, AND FROM WHERE. `git config --show-origin` names the file each value comes
# from; `git var` shows the identity git would stamp including GIT_AUTHOR_*/GIT_COMMITTER_* from the
# environment. Neither can see a `-c key=value` on someone else's command line - that is per-command
# and invisible from here, which is exactly why the commits below, not this block, are the check.
echo "check-identity: the identity this checkout would stamp right now"
for key in user.name user.email; do
  git config --show-origin --get-all "$key" 2>/dev/null | sed "s/^/  $key = /" || echo "  $key = (unset)"
done
echo "  GIT_AUTHOR_EMAIL = ${GIT_AUTHOR_EMAIL:-(unset)}"
echo "  GIT_COMMITTER_EMAIL = ${GIT_COMMITTER_EMAIL:-(unset)}"
echo "  git var GIT_AUTHOR_IDENT = $(git var GIT_AUTHOR_IDENT 2>/dev/null || echo '(unavailable)')"
echo "  git var GIT_COMMITTER_IDENT = $(git var GIT_COMMITTER_IDENT 2>/dev/null || echo '(unavailable)')"
echo "check-identity: range $range, want $want on both columns"

bad=$(git log --format='%H author=%ae committer=%ce %s' "$range" \
  | awk -v want="$want" '{ a=""; c=""; for (i = 2; i <= NF && (a == "" || c == ""); i++) { if ($i ~ /^author=/) a = substr($i, 8); else if ($i ~ /^committer=/) c = substr($i, 11) } if (a != want || c != want) print }')

if [ -n "$bad" ]; then
  echo "check-identity: these commits do not carry the noreply identity, so they are not landable:" >&2
  printf '%s\n' "$bad" | sed 's/^/  /' >&2
  echo "the rule is Mohamed Ashraf <$want> on BOTH the author and the committer column, and never a personal address" >&2
  echo "an identity that came from -c user.name/-c user.email beats every config: re-commit without it (commit-tree with GIT_AUTHOR_*/GIT_COMMITTER_* set) and preserve the old head first" >&2
  exit 1
fi

n=$(git rev-list --count "$range")
echo "check-identity: $n commit(s) in $range carry the noreply identity on both columns"
