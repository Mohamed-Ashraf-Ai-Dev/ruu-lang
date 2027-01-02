#!/bin/sh
# THE ONE PUSH PATH: identity checked, then pushed, then the ref read back.
#
# Two rules keep being the ones that cost a run:
#   1. the commits must carry the noreply identity (ci.yml:312-338), and a -c override on a commit
#      command beats every config, so "I checked my git config" proves nothing;
#   2. a push is not done when git says "->" - it is done when the remote ref reads back the sha you
#      meant to send.
# This does both in the order that matters: nothing is pushed unless tools/check-identity.sh passes
# on <base>..<branch>.
#
#   tools/push-branch.sh <branch> [--base=<ref>] [--lease=<old-sha>] [--remote=origin]
#
# --lease pins the push with --force-with-lease to the sha you expect the remote to hold, which is
# the only kind of force-push this repository allows, and only ever on a feature branch.
set -eu

branch=''
# THE DEFAULT RANGE IS origin/main..branch, AND IT IS THE RIGHT RANGE ONLY WHEN THE BRANCH WAS CUT
# FROM SOMETHING MAIN CONTAINS. A branch cut from a commit that is not an ancestor of main carries
# that commit's whole history into the range: on 25 Dec a branch cut at bef167e put 1,375 commits
# into it, most of them carrying the old personal committer address, and the branch was refused for
# its ancestors' sins - a false red of exactly the kind this repository spends its days removing.
# THE MERGE-BASE IS NOT THE FIX, and that was measured rather than assumed: on that branch the
# merge-base is 779f7a64, a real ancestor, so the range stayed 1,375 commits and a merge-base default
# would have changed nothing. There is no way to infer the cut point of a re-cut branch, so the only
# correct answer is to name it - and the refusal below says which flag to pass.
base='origin/main'
lease=''
remote='origin'
for arg in "$@"; do
  case $arg in
    --base=*) base=${arg#--base=} ;;
    --lease=*) lease=${arg#--lease=} ;;
    --remote=*) remote=${arg#--remote=} ;;
    -*) echo "push-branch: unknown option $arg" >&2; exit 2 ;;
    *) if [ -n "$branch" ]; then echo "push-branch: more than one branch given" >&2; exit 2; fi; branch=$arg ;;
  esac
done
if [ -z "$branch" ]; then
  echo "usage: tools/push-branch.sh <branch> [--base=<ref>] [--lease=<old-sha>] [--remote=origin]" >&2
  exit 2
fi

# THE CHECKER THAT SITS BESIDE THIS SCRIPT, not the one in the repository being pushed: this ran
# `git rev-parse --show-toplevel` first, which is the same path in the ordinary case and the wrong
# file the moment the wrapper is pointed at another repository - the wrapper's own test found it by
# pushing from a temp repo, where it looked for tools/check-identity.sh in that repo and found none.
self=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
local_sha=$(git rev-parse "$branch^{commit}")
# THE COMMIT I AM PUSHING IS THE COMMIT I BUILT. A branch NAME can resolve to a stale ref that has
# nothing to do with the work in hand - on 22 Dec a push named a branch whose local ref still pointed
# at the previous head, the remote matched that stale ref, and the wrapper printed "the push is what
# was sent" while the new commit had not left the machine. The ref comparison below was true and the
# claim was false, because it compared the remote to a name rather than to the work. So the tip must
# be HEAD, or the caller must say which commit they mean.
head_sha=$(git rev-parse HEAD)
if [ "$local_sha" != "$head_sha" ]; then
  echo "push-branch: NOT PUSHED - branch '$branch' is at $local_sha but HEAD is $head_sha." >&2
  echo "push-branch: check out the branch you built, or push from the worktree that has it." >&2
  exit 1
fi
echo "push-branch: $branch = $local_sha (HEAD), base $base"
# A REFUSAL THAT DOES NOT SAY WHICH RANGE IT READ SENDS THE READER TO THE WRONG FIX. This printed only
# the checker's verdict, so a refusal on unrelated history looked like a problem with the branch being
# pushed. It now names the range, how many commits are in it, and the first commit in it whose author
# or committer is not a noreply address - which is the fact that distinguishes "my commit is wrong"
# from "I am checking somebody else's commits".
if ! identity_out=$(sh "$self/check-identity.sh" "$base..$branch" 2>&1); then
  printf '%s\n' "$identity_out" >&2
  count=$(git rev-list --count "$base..$branch" 2>/dev/null || echo '?')
  echo "push-branch: NOT PUSHED - the identity check failed on the range $base..$branch ($count commits)." >&2
  bad=$(git log --format='%h author=%ae committer=%ce %s' "$base..$branch" 2>/dev/null | awk '$2 !~ /noreply/ || $3 !~ /noreply/ {print; exit}')
  if [ -n "$bad" ]; then
    echo "push-branch: the first commit in that range without a noreply identity is:" >&2
    echo "  $bad" >&2
  fi
  if [ "$count" -gt 50 ] 2>/dev/null; then
    echo "push-branch: that range is larger than any branch's own commits, so this branch is almost certainly cut from a base main does not contain. The merge-base is NOT the cut point for a re-cut branch - measured on 25 Dec, it left the range unchanged - so pass --base=<the commit this branch was cut from>." >&2
  else
    echo "push-branch: if that commit is not yours to push, the range is wrong - pass --base=<the commit this branch was cut from>." >&2
  fi
  exit 1
fi

# THE HOOK MUST BE ABLE TO RUN, AND A CONFIG READ DOES NOT PROVE IT CAN. A command-line
# GIT_CONFIG_PARAMETERS beats every config file, so a clone whose config says
# core.hooksPath=tools/hooks can still run no hooks at all: on 30 Dec this box set
# core.hooksPath=/dev/null there, and the first proof push went through with the hook "installed" and
# nothing firing. So this clears that override for its own git calls - the only way the hook fires
# from every box rather than from the boxes that happen to be configured - and then asserts that git
# RESOLVES a hook that exists and is executable. That is a positive test, not a reading of intent:
# it cannot pass when hooks are disabled, and it names the command that fixes it.
if [ -n "${GIT_CONFIG_PARAMETERS:-}" ]; then
  echo "push-branch: clearing GIT_CONFIG_PARAMETERS for this push so the pre-push hook can run (was: $GIT_CONFIG_PARAMETERS)"
  unset GIT_CONFIG_PARAMETERS
fi
hook=$(git rev-parse --git-path hooks)/pre-push
if [ ! -x "$hook" ]; then
  echo "push-branch: REFUSE - git resolves the pre-push hook to '$hook', which is not an executable file." >&2
  echo "push-branch: nothing is pushed from a box whose hook cannot fire. Fix it with: git config core.hooksPath tools/hooks" >&2
  exit 2
fi
echo "push-branch: pre-push hook resolves to $hook and is executable"

# THE DESTINATION IS WRITTEN OUT, both in the refspec and in the lease. `git push origin HEAD` does not
# create refs/heads/HEAD - it pushes to the remote's default branch - so the branch name alone is not a
# destination, and a lease pinned to refs/heads/HEAD would then be guarding a ref the push never touches.
if [ -n "$lease" ]; then
  echo "push-branch: pushing with --force-with-lease=refs/heads/$branch:$lease"
  git push --force-with-lease="refs/heads/$branch:$lease" "$remote" "refs/heads/$branch:refs/heads/$branch"
else
  echo "push-branch: pushing"
  git push "$remote" "refs/heads/$branch:refs/heads/$branch"
fi

remote_sha=$(git ls-remote "$remote" "refs/heads/$branch" | awk '{print $1}')
echo "push-branch: $remote refs/heads/$branch reads $remote_sha (expected $local_sha)"
if [ "$remote_sha" != "$local_sha" ]; then
  echo "push-branch: THE PUSH IS NOT WHAT WAS SENT - local $local_sha, remote $remote_sha" >&2
  exit 1
fi
echo "push-branch: ref read back, the push is what was sent"
