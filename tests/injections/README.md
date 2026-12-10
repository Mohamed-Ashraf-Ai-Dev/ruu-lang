# Injected defects

Each file here is a patch that plants a real defect in the compiler so a check can be shown to react
to it, or shown NOT to. Apply from the repo root with `git apply`, build the named fixture, then
`git checkout --` the touched file.

## last-use-mis-mark.patch

Plants the defect the call-site guard in `compiler/backend/llvm.js` exists to catch: the live-out
guard in `compiler/ir/takes.js` is disabled, so the last READ of a name in a statement is marked
`$owned` even when the name is still live afterwards. Build `tests/leak-struct-param-negatives/read_after.ruu`.

Measured 2026-12-10, in two stages.

1. Before the second look in `compiler/ir/takes.js` existed, the build SUCCEEDED: the call site
   reported `clonedHere=false owned=true`, the mis-marked argument arriving with no copy and with the
   `$owned` marker set, which is exactly the shape a legitimate move has. So the call-site guard in
   the backend catches a call site that is neither a copy nor a move, and it does NOT catch a wrong
   move - the marker is the claim being checked.

2. With `checkMarks` in place, the same patch now REFUSES the build, and the message names both
   computations:

       last-use mark is wrong for 'x': the liveness fixpoint reported it dead after step 10, and a
       forward walk from that step reaches step 8, which reads it.

   It refuses `read_after.ruu` and it also refuses a real conformance program under the same patch
   (`111_iter_extras.ruu`, name 'best', steps 8 and 0), so the refusal is not tuned to one fixture.

Run it before trusting a green build as "no live block was handed over": the second look is what
makes a green build mean something, and what it does not cover is written beside it in takes.js.
