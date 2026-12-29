# Ruu 1.0.3 release notes

Patch release. No new language surface: every form a program could write in 1.0.2 it can write here, and nothing it could not write before is now writable. What changed is that the leak gate refuses a reading it cannot trust, that nine branches of finished work are in the tree, and that a compatibility matrix with an evidence line on every row ships with it.

## What is in it

Nine merges on top of main at 345a5ccf. They follow, then the correction, which is a commit rather than a merge:

- #139 a base-block string local that a `return` does not name is freed. A function whose base block ended in a return freed none of its locals, so every helper that builds a string out of another string paid 32 bytes a call; the return can only hand a local out of the frame through the value it returns, so the node is no longer denied as a whole and the free reaches the return path after the ensures have read the value.
- #126 contract failure messages name the type on every backend, with four tests pinning what each backend prints.
- #127 the compatibility matrix, with a tree and an evidence line on every row, regenerated at this release's head.
- #128 a fixture that prints no verdict is not a pass, and must be declared.
- #131 the independent differential nightly, on a fresh corpus each night.
- #132 the tuple and Vec fields the struct free left behind are freed.
- #133 the two counters, and why one reading is never a verdict.
- ChainContextPos and MarkLigPos are implemented, plus the format-3 target-position fix. Main ran neither lookup at all, so two Arabic shaping lookup types with fixtures and expected output had never landed.
- The Arabic device stage is its own pull-request job, so an emulator boot and a stage run are checked on every pull request rather than only on main.
- A correction, not a merge: a dated note on `docs/RELEASE-NOTES-1.0.0.md` and `docs/RELEASE-NOTES-1.0.2.md`.

## The gate

The leak gate now prints what its instrument could not count. A row is refused, not reported, when the live counter dropped an insertion or truncated a probe chain: the tool prints `SATURATED` beside the number, the run exits non-zero, and the row is listed under "refused by the counter". Every row carries its own `n`, and every row declares whether it is `bounded` or `linear`, so a row that reads high at one `n` is re-measured rather than declared.

The expected set is the tool's own table, and both readers import that one file. The row set moved from 10 rows to 16, so a figure quoted from 1.0.2's notes was measured on a different table than the one this release ships.

## A correction to earlier notes

The figures in the 1.0.0 and 1.0.2 release notes were produced with the hand-run path those files describe: `LD_PRELOAD` the shim, run the program, read the `LIVE` line. That path cannot tell whether the program reached its own end, so a fixture that trapped at startup reads as a flat pair and looks like a clean shape. The current invocation is `node tools/leak-check.mjs --backend=llvm` for the shapes and `node tools/leak-gate.mjs` for the verdict; it withholds the number unless the program exited 0, the counter printed a total, and the program echoed the work it was given. Nothing in those files has been rewritten.

## What is not in it

- The real-projects set, the docs set and the clean-room package. They are next.
- The leak-gate counter series (#134, #123) and the independent-testing tool reconciliation (#130). Those branches carry their own copy of the shape table; the table now lives in `tools/leak/shapes.mjs` and a second copy is a second thing to forget, so they are re-cut against it rather than merged.
- The ayah shaping patch: it was re-cut onto the chained-context matcher and failed its first full run in the release tree, so it is held for the next release rather than landed on a red.
- The Amiri face patch: main carries the same face in two places and the patch replaces one of them, while the committed HarfBuzz reference was generated from the other.
- The unlanded test corpus: 32 branches add test files main has never had. Twelve of those tests name behaviour this release does not have, with the numbers they measure instead of the ones they assert, and they are recorded rather than landed.

## A known cost of working in a queue

A branch reconciled against a tree that has since moved is exactly as unreconciled as it was before, because the reconciliation is against a tree and not against a rule. Two branches in this release were re-cut against main and then conflicted again once the gate landed and changed the same files. The lesson is in the release because it cost a day, and because the same shape appeared in a floor copied from one instrument to another and in fixtures written alongside the fix they were meant to prove.
