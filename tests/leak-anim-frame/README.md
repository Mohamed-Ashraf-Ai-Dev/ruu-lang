# A timeline frame allocates nothing

Two fixtures, the same file at two frame counts. Each builds a two-track timeline, plays it with
looping on, and advances it once per iteration, sampling both tracks; the accumulator is printed so
the run proves the motion as well as the allocation. The second count is the same file with 2000
changed to 4000, so the per-frame figure is a difference between two iteration counts and not a
run-to-run comparison.

Measured on `b1238ca` (patch 0040), host, llvm backend, release, with the live-block counter
(`tools/leak/mtrack_live.c`: `cc -shared -fPIC -O2 -o mtrack_live.so mtrack_live.c -ldl`, then
`LD_PRELOAD=./mtrack_live.so ./program`). `LIVE total=` is blocks and requested bytes alive at exit.

| fixture | 2000 frames | 4000 frames | per frame |
| --- | --- | --- | --- |
| anim_frame_2000.ruu / _4000.ruu | 27 blocks / 1,070,024 B | 27 blocks / 1,070,024 B | **0.00 / 0.00** |

The printed answers are the motion check: 53519360 at 2000 frames and 107038720 at 4000, exactly
double, so the sampler ran the same motion twice as long rather than being optimised away.

The 27 blocks are the floor plus setup: the runtime's own 4,096-byte block, the canvas, and the
timeline's four Vecs growing to hold six keys. None of them is per frame, which is what the two
identical columns say.

## What this does not claim

- It does not claim the timeline is allocation-free to build. `key()` inserts into the middle of a Vec
  and `track()` pushes; both allocate, and both are setup.
- It does not claim anything about drawing. Sampling a timeline is not the same as drawing what it
  animates, and a frame that draws allocates whatever the drawing allocates.
- The counter sees libc allocations only. A block obtained any other way is invisible to it, exactly
  as `tools/leak/README.md` says.
