# Patch positions

Every finished patch has one row here and one position. The position changes when the patch's
position changes, not when the patch arrives. A patch that exists only as a file, and has no row
here, is the failure this file exists to prevent: on 30-31 December four finished patches - the
counter fixture, the IME fix, the gfx docs and the bindLocal site survey - were measured, proved,
and then invisible, and the only way to learn whether the work was queued or lost was to ask.

Positions, one per row, and nothing else:

- **LANDED** - on main. The row names the commit and the PR that carried it.
- **NEEDS A PR** - the change is on a ref on origin; nothing is open for it.
- **QUEUED BEHIND THE WINDOW** - on a ref, deliberately waiting for main's push run to certify.
- **NEEDS A RE-CUT** - wanted, but its carrier does not contain current main, so the change is
  re-cut from the patch rather than merged up.
- **NEEDS A DECISION** - the next step is a choice only the user makes.
- **DROPPED** - superseded, and the row names what replaced it.
- **UNKNOWN** - work that was finished or started and whose fate nobody can state: not
  landed, not visibly queued, not provably dropped. A row sits here honestly until someone
  names the replacer, or names the abandonment and its reason. A list that can only say
  "dropped" will call lost work dropped, and lost work is the thing this file exists to catch.

The carrier column is a ref or a PR number, and its sha was read from origin, not from a report.
Shas are written in full where they are the identity of a patch; digests are `sha256:` plus 64 hex.

Last verified against origin and the API: 2026-12-31 20:06Z.

| patch | what it is | carrier | position | what changes it |
| --- | --- | --- | --- | --- |
| alias-container-escape, sha256:3278fac626d8a5fedbe52560ceb7b93b4c925d56c38b41e07516fa359fa9a2 | a borrow carried through an alias into a container is refused like the borrow | commit 2cf129c4 in main, PR #831 merged 2026-12-31T02:26:41Z | LANDED | nothing. The file in /downloads is a courier for a change that landed 1h53m after it was written |
| bindlocal-site-survey, sha256:36745b263d403f66b160362605bab2857fa2f926e3255e4fa4102203be67f778 | the eight bindLocal maybeClone sites measured per call, two of them leaking, with a control for each; 18 fixtures and 9 rows | `patch/bindlocal-site-survey` d125bc75f495db8865fbd6d121d38f971d9f8479 (verbatim, base fc85a6b) and `leak/bindlocal-site-survey` 42560642b632e16fb7f17402bc89bf0908501128 (re-cut on 2b194165) | QUEUED BEHIND THE WINDOW | main's push run goes green, then a PR from 42560642. The gate has not been run on it. The PR body carries the band caveat: 12.44 B at n=2,000 to 15.00 at n=100,000 because to_string(i) gains digits |
| arabic-abi-package, sha256:0f3aadde24893663899b39683304c7d69d0311982c4276e7869cb139f54eb7f7 | the arabic device stage names the package it drives, so the ABI record reads the app it ran | PR #845, head 125303787129fe72cb0d27e235aa3b48ebcbe3a4 (main merged in, plus the emu.sh exit-reason commit), run 53010543792 | NEEDS A PR | its own test (node 22) success at 12530378, then a fast-forward to it. This is the only thing that closes the arabic device stage red |
| emu.sh exit reason (rides with #845) | the contract block says which of the four things set the exit code, and that an unrecorded primaryCpuAbi is a precondition rather than a failed stage | commit 12530378 (on the #845 head move) | NEEDS A PR | the same push as #845. It changes no exit code |
| kbd-assert-the-real-mechanism, sha256:d7c62e060bbdafa0840f0408ea3776e2679a92ebb2a6c81705eb980b042a3ff1 | the keyboard assertion measures the real mechanism instead of the frame count | PR #848, head d75ca6ef | NEEDS A PR | its run concludes green and it still contains main. Lands before the IME patches |
| todo-app-surface-size, sha256:ad355a75cc474dbf2527f4be05437ae47962671f419722fbb80af199731d23e9 | the todo-app surface size example | `wrapper/todo-app-surface-size` 6473e5bd7079deef7ec0dd479e6669368598f913 | QUEUED BEHIND THE WINDOW | #848 and the IME wrapper land first, then a PR from this ref |
| IME inset, the keyboard is an inset the surface shrinks by | the wrapper reads the IME inset on a 500 ms sampler while the app is in front, because the listener is never entered on this wrapper | `wrapper/ime-inset-on-main` a6dbeb73191175c71020c989298c826c9d97a84c - the hunk re-cut onto 2b194165 (MainActivity.java +80 -4) with classes.dex rebuilt from it (218,436 B, sha256:f15c03f6a5984c97da9fa5c7f5f72f1de86e5790dcfdc83bdbc60368470a07cf) and its source digest written | NEEDS A PR | #848 lands first, and not as a preference: the rotation assertion that reds main today counts 'inset dispatch', a string this wrapper never emits, so the recut cannot turn it green - #848 makes it ask whether the surface changed shape instead. The dex came from a dispatch of .github/workflows/wrapper-dex.yml at 86e1435c (run 53009353717, artifact 18346504633) - that workflow is the only producer, and nothing in CI rebuilds the shipped dex. `wrapper/ime-inset-recut` 896bca8e is the pre-main carrier: its tree predates the biokey device scripts, so it is re-cut rather than merged up. #787 (head 8c42e7fd) is a stale carrier |
| decimal value + note, sha256:0606691fab781babfcc098381e6edc8b89bdd6d9232bd183e7b706e7f9182b2a and sha256:74f30c0545ed3da9d30263d9b6cd8c18ef2053aa67c2aa7d58d13e0ffd28d878 | the decimal value change and its note | `batch/decimal-value` f919e3be3395ad45ecd454af9f85f2e4614009fa | QUEUED BEHIND THE WINDOW | a PR once main's push run is green and #845 has landed |
| alias refusal + abs_param repro + the lane's eight + the changelog, sha256:cd260cedd0b8365781eac2e6ad3c98bfaa10a391674e4f3581dea61f28c20591 and sha256:aba8252eaa7624590730df62ae429bf7f0f743d2f118636f1273619309db5ee7 | the alias refusal with its repro, four window/borrow commits, the closure and checker work, the changelog | `batch/alias-then-window` = `batch/window-borrow-on-main` = facc51584dfaab9dee6ec250a908005f409cd57d, carried by PR #846 | NEEDS A PR | #846's run 53005065273 goes green at facc5158 and it still contains main |
| leak four: 6340defe, 9a5579b2, 1ef4f4f6 (b0763952 dropped) | four leak-gate rows | PR #847, head 1ef4f4f6, old carrier | NEEDS A RE-CUT | re-cut the three kept commits onto current main. The old carrier is not merged up |
| leak fixture-path checker | a script that checks every fixture path the leak table names against the tree, 45/45 present | `tools/leak-fixture-paths` 6c8cad73d11d81bc403b9b1a7043cec5db27c1ac | NEEDS A PR | a PR, plus the schedule row that turns it from a thing somebody remembers into a check |
| tools/push-branch hook | refuse to push from a box whose pre-push hook is not installed | PR #821, head fa8b108e | NEEDS A DECISION | the user decides whether it is wanted. Nothing has queued it |
| arabic recut batch | the required picture, the width-cache sentinel, the arabic widths | PR #682, head a100d339 | NEEDS A RE-CUT | its turn in the re-cut batch below |
| stdlib to_utf8 NUL refusal | a NUL in binary::to_utf8 is a named error on all four backends | PR #310, head a8d97e9e | NEEDS A RE-CUT | its turn in the re-cut batch below |
| nest OOR guard | the nest out-of-range guard | `fix/nest-oor-guard` a4798126382cf50cb9d766bbaf56188871ffc8b3 | NEEDS A RE-CUT | its turn in the re-cut batch below |
| device no-shot settle | a no-shot check settles the screen instead of measuring a moving one | PR #280, head 050a216d | NEEDS A RE-CUT | its turn in the re-cut batch below |
| method string return, sha256:56e30daad586aeebd3ca5ee1b260d8ac3c1da093416f66975be6efa618b763a6 | a method that builds its string hands the block to the caller, as a named function does, with its own guard test and five fixtures | PR #849, head 3413edcb458959fa106e1134d2f73862e9d6c798 | NEEDS A PR | the normal test lane at that head, on a base that contains main. Its guard was shown failing on 2b194165 ("method_local: 1 blocks a call stayed live, expected 0") and passing on the patched tree |
| poison lane, sha256:6ffd152b0c52b8dfe3f68e7c0425411e7f3c0d6b20df1bf7df683809e7bb690d | an mprotect poison pass over all 77 leak rows, with a self-test that fails the lane if the instrument never fires | `test/poison-lane` 05650a99c17b1a62801a45df0ad2d18ab87fad52 | QUEUED BEHIND THE WINDOW | a PR after the window, carrying the CI job wiring beside the leak gate. The bundle's commit carried a sandbox identity, so the ref on origin is a re-commit with the noreply identity on both columns, same tree and message; the original head 37aab9d7 is preserved in the bundle |
| gfx JS seam, sha256:e05ba8d7999bfc0894c966c6a9d63ac672b77ab89058dc7dcc28e84e4098a6ca | the nine gfx seam functions ported to a JS host, with a parity gate that compares the C and JS surfaces byte for byte and their accessor values | `gfx/js-seam-parity` 59ab738f16a9138b16fb5e1946f6c769a0b4f5c3 (cut on 2b194165, three new files +255, no existing backend file touched) | QUEUED BEHIND THE WINDOW | a PR once main's push run is green. A PORT AND A GATE, NOT A CAPABILITY: nothing calls the host yet and a wasm build still cannot see gfx - do not report it as one |
| 733cbc684 | a change recorded earlier as dropped as superseded, with nothing anywhere naming what replaced it | none: no ref, no PR, no commit reachable on origin | UNKNOWN | someone names the replacer, or names the abandonment and its reason. Forcing this row into DROPPED would be the list lying in the same way the rows did |


## Scope: what is in this file and what is not

These are the patches we intend to land. The repository has 256 open pull requests today, and 9 of
them are rows here: #280, #310, #682, #821, #845, #846, #847, #848, #849. The other 247 are an
archive, and the rules above say why none of them is merged up - only a PR that contains current main
is a landing candidate, an older PR is not merged up to be landed, and if its change matters it is
re-cut from the patch onto current main. The archive is not a queue and this file does not list it.

256 is an upper bound on that archive rather than a census of the work: a PR can belong to a batch
with no label, and a change can exist as a ref with no PR at all - which is how five of the rows
below spent their first day, and how one of them spent thirty-two hours as a file.

On labels: `ready` marks one open PR today (#653, head 769800f0), and `needs-recut` marks 99. #653 is
245 commits behind main - compare main...769800f0 says diverged, 3 ahead - so it is not a landing
candidate however it is labelled. This file does not quote label counts as positions, because a label
records that somebody once thought the work was good while a row records a measured position read
from origin. The number worth watching is not how many PRs are open; it is whether the next PR
anybody cuts is cut on current main, which is what the rules at the top are for.

## The order behind the window

A LIVE DEFECT COMES FIRST, ahead of everything below: a string stored into a module-level var is not copied (compiler/backend/llvm.js FnGen.prototype.diesBefore checks the destination's depth before livePlaceRoot, and a module var has no depth), and 4ba793a's clear() now frees the element blocks that used to compensate. Measured on 2b194165: an llvm build prints an empty string after `g = v[0]; v.clear();` where the interpreter prints 1000. The fix is the predicate ordering plus a fixture that reads the string after the container's block ends.

When main's push run is green and #845 has landed: the re-cut #847, then the leak-gate
`--informational` change (it exits 0 unconditionally today, so a tool failure reads as a pass; it
should refuse nothing on a verdict and still exit non-zero on a harness failure) after the exec fix,
then the fixture-path script on a schedule, then the javac job for
`compiler/backend/apk/wrapper/dev` on its own (the wrapper is compiled today only inside the bridge
job's third test), then the shrink budget in `tools/fuzz/differential.mjs`, then the stderr
classification. The re-cut batch follows: #682, #310, `fix/nest-oor-guard`, #280.

