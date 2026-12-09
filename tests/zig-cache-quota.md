# A full zig global cache fails builds, and the failure blames ruu

A suite run on 2026-12-07 went red on tests/vec_drop.test.js and tests/vec_drop_params.test.js with

    error: failed to create '/home/sandbox/.cache/zig//o/1b883cd830ec933b6809d0cba2d88db8': LinkQuotaExceeded
    ... internal error while processing main.ruu: the runtime C does not compile ...
    this is a bug in ruu, not in your program.

Both lines are misleading for this cause. The build is fine; the zig global cache had grown to 37 GB
with about 65,000 entries in its `o/` directory, and creating one more entry failed. The compiler
reports any failure while building the runtime C as an internal error, so an environment failure
reads as a product defect and turns real tests red.

What to do: give every run its own cache. The suite harness exports

    ZIG_GLOBAL_CACHE_DIR=/tmp/zigcache-fresh

and the shared cache at /home/sandbox/.cache/zig is disposable - deleting `o/` and `tmp/` under it
is safe and dropped it from 37 GB to 681 MB. A verdict collected while the cache was full is not a
verdict: it was thrown away and re-collected, which is how the two files above turned out to be
green at the branch base and red only from e1fbb22 onward for a reason of their own.
