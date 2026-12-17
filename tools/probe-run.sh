#!/bin/bash
# Run a host probe so that the picture it writes lands in a scratch directory, not in the tree.
#
# WHY THIS EXISTS. Probes that render a picture for a human write it with a bare filename -
# fs::write_text("subpixel.ppm", ...) - which resolves against the process's working directory, and
# fs:: is rooted there as well (setFsRoot in compiler/backend/runtime.js). So the working directory
# is not a detail of the recipe, it IS the sandbox. Run from the repo root, the picture lands in the
# tree: one of these renders got into a commit and had to be amended out, and the first answer - a
# `*.ppm` line in .gitignore - was worse, because it makes the litter invisible instead of absent.
#
# The fix cannot be a path the probe is told about, and that is measured rather than assumed:
#   1. $GFX_DIR is the ANDROID WRAPPER's files directory, not a scratch variable. channel, sound,
#      androidapi, asset, router, screen and android in compiler/stdruu all read it and refuse with
#      "GFX_DIR is not set: not running inside the Android wrapper". Overloading it sends a probe's
#      picture into the app's data dir under the wrapper.
#   2. os::env needs --cap=env at runtime, and the text tests build their entries without it, so a
#      probe patched to read a directory variable died before drawing.
#   3. A path outside the working directory is REFUSED by fs::, not redirected - and with the write
#      refused the probe still exited 0, which is the defect tests/probe_write_failure.test.js closed.
# So the scratch directory is a property of WHERE THE RECIPE RUNS. This script is that property: it
# builds into a temp directory, runs the program with that directory as its working directory, and
# then tells you where anything it wrote can be read.
#
# A probe that READS a file (a font, a corpus) must be given a path inside that directory - copy the
# input in first - because the same root that confines the write confines the read. Set PROBE_RUN_IN
# to a directory to copy its contents in before the run.
#
# Usage:
#   tools/probe-run.sh <entry.ruu> [build flags...]
# Prints the program's own output, then a final line:
#   scratch <dir> wrote <file> [<file> ...]
# and exits with the program's status. The directory is kept on failure or with --keep, and removed
# otherwise.
set -uo pipefail

if [ $# -lt 1 ]; then
  echo "usage: tools/probe-run.sh <entry.ruu> [build flags...] [--keep]" >&2
  exit 2
fi

ENTRY=$1; shift
KEEP=0
FLAGS=()
for a in "$@"; do
  case "$a" in
    --keep) KEEP=1 ;;
    *) FLAGS+=("$a") ;;
  esac
done

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT" || exit 2
SCRATCH=$(mktemp -d "${TMPDIR:-/tmp}/ruu-probe-XXXXXX") || exit 2

cleanup() {
  if [ "$KEEP" -eq 0 ] && [ "${STATUS:-1}" -eq 0 ]; then rm -rf "$SCRATCH"; fi
}
trap cleanup EXIT

if [ -n "${PROBE_RUN_IN:-}" ]; then
  cp -R "$PROBE_RUN_IN"/. "$SCRATCH"/ 2>/dev/null || true
fi

node bin/ruu.js build "$ENTRY" --backend=llvm --out="$SCRATCH/p" "${FLAGS[@]+"${FLAGS[@]}"}" || {
  echo "build failed for $ENTRY" >&2; STATUS=1; exit 1; }

# The run's working directory IS the sandbox: a bare filename the probe writes lands here, and a
# path outside it is refused rather than silently redirected somewhere else.
(cd "$SCRATCH" && ./p/program)
STATUS=$?

WROTE=$(cd "$SCRATCH" && find . -type f ! -path './p/*' | sed 's|^\./||' | sort | tr '\n' ' ')
echo "scratch $SCRATCH wrote ${WROTE:-nothing}"
exit "$STATUS"
