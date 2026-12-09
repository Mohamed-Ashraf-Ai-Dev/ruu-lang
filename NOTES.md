# ws/compiler-lane-stack-61d1a361

This branch is a shelf, not a queue entry. It exists so that an unpushed work-in-progress stack
survives: at the time it was pushed these eleven commits existed only in one sandbox worktree and one
thin bundle, both on disks that reset.

No pull request covers this branch. Do not open one from it, do not merge it, and do not let it near
main.

What it holds, from c8d608d4 to 61d1a361:

- The tuple and field-store fixes (873be76, 4265e51, 9bee0ea, 716b1a5, 5c8a369, b743cdb, 881c4c1) are
  superseded by #36, which carries the same work rebased onto current main.
- The fresh-Vec field-store pin (3140fac) is superseded by #48.
- The module-var TLS hoist, its fixtures and the dominance fix (2eef672, c7a4684, 61d1a36) are the
  three commits that went to main by way of #49.

Read the pull requests, not this branch. It is here so the work is not lost.

The committer on six of the eleven commits (873be76, 4265e51, 9bee0ea, 716b1a5, 5c8a369, b743cdb) is
the build identity of the sandbox that cut them, not a person's address and not the account's. The author
column is the account's noreply identity on all eleven. Left as cut: nothing depends on this branch and
rewriting pushed history for a cosmetic field is not worth the risk.
