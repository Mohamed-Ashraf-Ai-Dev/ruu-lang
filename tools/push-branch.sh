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
sh "$self/check-identity.sh" "$base..$branch" || {
  echo "push-branch: NOT PUSHED - the identity check failed above" >&2
  exit 1
}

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
