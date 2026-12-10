# Injected defects

Each file here is a patch that plants a real defect in the compiler so a check can be shown to react
to it, or shown NOT to. Apply from the repo root with `git apply`, build the named fixture, then
`git checkout --` the touched file.

## last-use-mis-mark.patch

Plants the defect the call-site guard in `compiler/backend/llvm.js` exists to catch: the live-out
guard in `compiler/ir/takes.js` is disabled, so the last READ of a name in a statement is marked
`$owned` even when the name is still live afterwards. Build `tests/leak-struct-param-negatives/read_after.ruu`.

Measured 2026-12-10:

- The build SUCCEEDS. The call site reports `clonedHere=false owned=true`: the mis-marked argument
  arrives with no copy and with the `$owned` marker set, which is exactly the shape a legitimate move
  has, so the guard is silent.
- So the guard catches a call site that is neither a copy nor a move, and it does NOT catch a wrong
  move. A detector for this defect has to establish liveness independently of the marker.

Run it before trusting a green build as "no live block was handed over".
