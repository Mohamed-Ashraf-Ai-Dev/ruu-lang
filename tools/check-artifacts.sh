#!/bin/bash
# Tracked build and cache artefacts, checked so nobody has to remember to look.
#
# The class: things a tool writes into the tree and a commit then picks up by accident. A tracked
# .pyc arrived in a shaping bundle on 2026-12-08 and had to be removed from a landing commit; the
# point of this script is that the next one is caught by a command rather than by someone noticing.
#
#   tools/check-artifacts.sh [rev]     (default HEAD)
#
# Exit 1 with the list when something in that class is tracked at rev, 0 when the tree is clean.
set -uo pipefail
rev="${1:-HEAD}"
if ! git rev-parse --verify --quiet "$rev^{commit}" >/dev/null; then
  echo "no such revision: $rev" >&2
  exit 2
fi
hits=$(git ls-tree -r --name-only "$rev" | grep -E '(^|/)__pycache__/|\.pyc$|(^|/)node_modules/|(^|/)\.DS_Store$|\.log$|(^|/)dist/|(^|/)\.zig-cache/|\.o$|\.a$|\.so$' || true)
if [ -n "$hits" ]; then
  echo "tracked build or cache artefacts at $rev:"
  printf '%s\n' "$hits"
  exit 1
fi
echo "no tracked build or cache artefacts at $rev"
