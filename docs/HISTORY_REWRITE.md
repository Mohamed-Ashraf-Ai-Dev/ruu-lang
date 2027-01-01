# The history rewrite of 2026-12-25

This repository's history was rewritten once, on 25 December 2026, to remove a personal email
address from every commit that carried it. Nothing about the code changed: every tree in the
repository is the same tree it was before, and this page exists so that a clone taken before that
date does not look like a mystery later.

## What changed

- The author and committer columns of every commit carrying the address were replaced with the
  GitHub noreply address this project uses everywhere else.
- 85 commits carried it. Rewriting them moved the sha of **3,860** commits that are no longer
  reachable under their old ids, left **1,021** commits untouched because nothing above them was
  rewritten, and collapsed **8** commits into duplicates - two commits that differed only in the
  address become one commit once the address is the same. The reachable set went from 4,881 commits
  to 4,873.
- Every branch (561) and every tag (14) was rewritten and force-pushed; `main` was pushed last with
  branch protection lifted for the push and restored immediately afterwards. The tag NAMES are
  unchanged.
- `main` went from `f11d5b23d7ce88611037589e88b0296404f27b0d` to
  `783e2f6f0fb2a7baafb58f043ad7d14d0fa58daa`. The tree is the same in both:
  `3253b2c8051206154c169633c965bb88e6d07178`.

## What a clone from before that date has to do

Do not merge or cherry-pick the old commits back in: they are the same content under different
ids, and a merge of the two histories duplicates every change. Take the new history instead:

```sh
git fetch --all --force --prune
git reset --hard origin/main      # on a branch you have not got work on
```

If you have work of your own on top of an old commit, rebase it onto the new history and check the
diff is empty against what you had: the trees did not change, so a rebase that moves content is a
mistake in the rebase.

## What it cost, so the next one is planned

Force-pushing 561 branches re-triggered CI on every one of them that has a workflow watching it: 470
runs were created in the twenty minutes after the rewrite, and 373 of them were still waiting for a
runner when it was measured. That is not a fault in the rewrite - it is what a rewrite does on a
repository this size - but it is worth knowing before doing it again: the branch-triggered workflows
are the ones to drain or disable first, because they will queue a run per branch and the work that
matters will sit behind them.

## A sha from before the rewrite is not a question, it is a false answer

**Any check of the form "has main moved past `<sha>`" is permanently true after a rewrite.** The old
sha is no longer an ancestor of anything, so `git rev-list --count <old>..main` counts every commit
that was ever reachable from main, and a range query over it lists history that is not movement.

Two lanes lost time to this within a day of the rewrite:

- A wake trigger carried the clause "main has moved past `bef167ee` with a commit touching
  `gfx.llvm.ruu`". After the force-update `bef167ee` is not an ancestor of main, so the range always
  listed commits and the clause fired on every cycle.
- Another lane measured "1393 commits" of movement between an old baseline and main. None of it was
  movement; it was the whole history, counted again.

**The fix, in every case, is a content check.** Ask whether the file still contains the thing, whether
the function still reads that value, whether the test still asserts that line. That answer survives a
rewrite; an ancestry question does not.

So when a trigger, a wake prompt or a script behaves oddly after a rewrite, check for a pre-rewrite
sha first. Do not measure movement with `rev-list --count` across it, and do not re-express the check
by picking a newer sha - the next rewrite makes that one false too.

## What is still true, and cannot be fixed from here

- **Unreachable commits can still answer by sha.** GitHub serves a commit by its id for a while
  after nothing points at it any more. The old `main` head answered at the time of writing.
- **A fork keeps its own copy.** Nothing done in this repository reaches a fork.
- **`refs/pull/*` are not ours to rewrite.** Every pull request keeps its own head and merge refs,
  and those still point at the pre-rewrite commits. They are outside the branch and tag namespaces,
  so the rewrite could not touch them, and the only way to remove them is to delete the pull
  requests themselves.
