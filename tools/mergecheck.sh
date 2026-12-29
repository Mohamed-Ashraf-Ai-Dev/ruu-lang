#!/bin/sh
# Does a branch merge cleanly onto a base? A REAL merge, in a throwaway worktree, with three
# outcomes and no fourth:
#
#   CLEAN      exit 0  the merge succeeded; the staged diffstat is printed so its size is read
#   CONFLICT   exit 2  the merge conflicted; the count and the file names are printed
#   NO VERDICT exit 3  the merge failed for a reason that is not a conflict
#
# THE THIRD OUTCOME IS THE POINT. This box has git 2.34.1, where `git merge-tree --write-tree` does
# not exist: it exits 128 and prints nothing. A check written against it reads that empty output as
# "zero conflicts" and reports a branch as clean when it never looked - which is how three branches
# were reported clean in one session before anyone noticed the flag was unknown. So when the merge
# cannot be performed, this says so and refuses to answer, rather than letting an absence of output
# stand in for a verdict.
#
# usage: tools/mergecheck.sh <base> <sha> [--repo DIR]
# The base and the sha are both commit-ish. Nothing in the repository is changed: the merge happens
# in a worktree under a temporary directory, which is removed on every path out.
set -u
repo=$(pwd)
base=""; sha=""
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) repo=$2; shift 2 ;;
    -h|--help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    --*) echo "mergecheck: unknown option $1" >&2; exit 64 ;;
    *) if [ -z "$base" ]; then base=$1; elif [ -z "$sha" ]; then sha=$1; else echo "mergecheck: too many arguments" >&2; exit 64; fi; shift ;;
  esac
done
[ -n "$base" ] && [ -n "$sha" ] || { echo "usage: tools/mergecheck.sh <base> <sha> [--repo DIR]" >&2; exit 64; }
cd "$repo" || { echo "mergecheck: no such repository: $repo" >&2; exit 64; }
git rev-parse --git-dir >/dev/null 2>&1 || { echo "mergecheck: not a git repository: $repo" >&2; exit 64; }

tmp=$(mktemp -d "${TMPDIR:-/tmp}/mergecheck.XXXXXX") || { echo "mergecheck: cannot make a temporary directory" >&2; exit 3; }
wt="$tmp/wt"
cleanup() { git worktree remove --force "$wt" >/dev/null 2>&1; rm -rf "$tmp"; }
trap cleanup EXIT INT TERM

if ! git worktree add --detach "$wt" "$base" >"$tmp/add.log" 2>&1; then
  echo "NO VERDICT: cannot check out the base $base, so this says nothing about $sha: $(tail -2 "$tmp/add.log" | tr '\n' ' ')"
  exit 3
fi

if git -C "$wt" -c user.name=mergecheck -c user.email=mergecheck@invalid merge --no-commit --no-ff "$sha" >"$tmp/merge.log" 2>&1; then
  summary=$(git -C "$wt" diff --cached --stat | tail -1 | sed 's/^ *//;s/ *$//')
  names=$(git -C "$wt" diff --cached --name-only | tr '\n' ' ' | sed 's/ *$//')
  echo "CLEAN: $summary: $names"
  exit 0
fi

n=$(grep -c '^CONFLICT' "$tmp/merge.log")
if [ "$n" -eq 0 ]; then
  echo "NO VERDICT: git merge failed without a conflict, so this says nothing about $sha: $(tail -2 "$tmp/merge.log" | tr '\n' ' ')"
  exit 3
fi
echo "CONFLICT: $n file(s): $(grep '^CONFLICT' "$tmp/merge.log" | sed 's/^CONFLICT ([a-z]*): Merge conflict in //' | tr '\n' ' ' | sed 's/ *$//')"
exit 2
