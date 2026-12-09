#!/bin/bash
# bench-framebench.sh <tag> - blocks per frame for examples/masrofy/framebench.ruu, by the
# 200/400 subtraction: build at 200 frames and at 400, run both under the allocation counter,
# subtract, divide by the frame difference. One build is not a frame number.
#
# WHY THE GUARDS BELOW EXIST. This bench used to start with `git checkout -- .`, which discards
# unstaged edits. A variant measured that way silently rebuilt WITHOUT the file that had just been
# edited and reported the baseline number twice - and "no change" reads as a finding, so the
# mistake was in the direction that reassures. On 9 Dec 2026 that reported "the tuple trio changes
# nothing" when the truth was 528 -> 148. The bench now refuses a dirty tree outright and prints
# the sha256 of every source it built, before and after, so a run cannot be mistaken about what it
# measured.
#
# USAGE
#   bench-framebench.sh <tag>              measure the current commit
#   TREE=/path/to/worktree bench-framebench.sh <tag>
# A variant is a COMMIT. To measure one, make a worktree or a branch and run it there; do not
# leave edits in the tree, because the run will refuse.
#
# REQUIRES
#   RUU_ZIG pointing at a zig binary, node on PATH, and the allocation counter at MTRACK
#   (default /tmp/mtrack_live.so) - an LD_PRELOAD shim that prints "LIVE total=... size=16 ..."
#   lines at exit.
set -euo pipefail

TAG=${1:?usage: bench-framebench.sh <tag>}
TREE=${TREE:-$(git rev-parse --show-toplevel)}
MTRACK=${MTRACK:-/tmp/mtrack_live.so}
SRC=examples/masrofy/framebench.ruu
# Every file whose content can change the number. Add to this list when a variant touches more.
WATCH="$SRC compiler/backend/llvm.js compiler/stdruu/shape.ruu compiler/stdruu/ttf.ruu compiler/stdruu/gsub.ruu compiler/stdruu/shapedraw.ruu engine/gpu/gfx.llvm.ruu"

cd "$TREE"

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "bench: REFUSING TO RUN - the tree is dirty, so the build would not be the commit it names:" >&2
  git status --short --untracked-files=no >&2
  echo "bench: commit the variant, or run this from a worktree at that commit." >&2
  exit 2
fi
if [ ! -f "$MTRACK" ]; then echo "bench: no allocation counter at $MTRACK" >&2; exit 2; fi
# The host framebuffer shim, the same one tests/_shim.js hands the other host builds.
SHIM=${SHIM:-$(node -e 'import("./tests/_shim.js").then(m=>console.log(m.hostShim()))')}

COMMIT=$(git rev-parse --short HEAD)
echo "bench $TAG at $COMMIT"
echo "--- sources this run will build ---"
sha256sum $WATCH | tee "/tmp/bench-$TAG-before.txt"
BEFORE=$(sha256sum $WATCH | sha256sum)

for N in 200 400; do
  sed -i "s/let frames: int64 = [0-9]*;/let frames: int64 = $N;/" "$SRC"
  node bin/ruu.js build "$SRC" --backend=llvm --module-root="$TREE/engine/gpu" \
    --link="$SHIM" --fs-root="$TREE" --out="/tmp/fb-$TAG-$N" >/dev/null
  LD_PRELOAD=$MTRACK "/tmp/fb-$TAG-$N/program" 2>&1 \
    | grep -E "LIVE (total|size=16|size=32|size=64)" > "/tmp/out-$TAG-$N.txt"
done
git checkout -- "$SRC"

AFTER=$(sha256sum $WATCH | sha256sum)
if [ "$BEFORE" != "$AFTER" ]; then
  echo "bench: SOURCES CHANGED DURING THE RUN - this number is not about $COMMIT" >&2
  diff "/tmp/bench-$TAG-before.txt" <(sha256sum $WATCH) >&2 || true
  exit 3
fi

python3 - "$TAG" <<'PY'
import sys
tag = sys.argv[1]
def get(n, key):
    for line in open('/tmp/out-%s-%s.txt' % (tag, n)):
        parts = line.split()
        for i, tok in enumerate(parts):
            if tok == key:
                return int(parts[i + 1].split('=')[1])
            if tok.startswith(key + '='):
                return int(tok.split('=')[1])
    raise SystemExit('missing ' + key + ' in run %s' % n)
t200, t400 = get(200, 'total'), get(400, 'total')
# A SHAPE CHECK, NOT A THRESHOLD, and the difference matters: a constant floor here would fail
# the bench exactly when the frame gets cheap, which is the >= 90 floor in a new place. All this
# asserts is that the loop ran and allocates something - the 400-frame total must exceed the
# 200-frame total. 528 blocks a frame and 148 blocks a frame both pass; a frame that allocates
# nothing does not, and neither does a build that never entered the loop.
if t400 <= t200:
    raise SystemExit('the 400-frame run did not allocate more than the 200-frame run '
                     '(total %d vs %d) - the frame loop did not run, or this frame allocates '
                     'nothing at all' % (t400, t200))
print('%-10s per frame blocks %.1f' % (tag, (t400 - t200) / 200.0), end='')
for k in ('size=16', 'size=32', 'size=64'):
    print(' | %s %.1f' % (k, (get(400, k) - get(200, k)) / 200.0), end='')
print()
PY
