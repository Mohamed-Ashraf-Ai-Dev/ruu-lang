#!/bin/bash
# The guard around the diagnostic copy of the tree.
#
# The class switch-off probe is built from a copy of this checkout with `const PROF` flipped, because
# with PROF false the switch is a no-op and the probe measures nothing. The copy is what makes the
# guarantee structural: this checkout is never modified, so there is no window in which a flipped tree
# could be built. That is worth something only if it can be seen to fire, so every check here is also
# run against a scratch repo with the failure put in on purpose - switch-tree-guard-test.sh watches each
# one refuse, including the one that a commit would otherwise hide.
#
# Check 1, first because it is the one a commit can hide: examples/masrofy/ui.ruu must be the blob of
# the ref this run was dispatched from, not merely the blob of HEAD. A flip committed into the checkout
# leaves a clean status and would pass a HEAD-relative check.
# Check 2: no tracked path other than the wrapper's classes.dex and its .java-sha256 changed. Those two
# are tracked build products that any APK build rewrites, and a guard that demanded a clean tree reded a
# correct build in run 48693032493; every other tracked change is refused and named.
#
# Usage: switch-tree-guard.sh [repo-dir] [ref]
set -uo pipefail
cd "${1:-.}" || { echo "::error::switch-tree-guard: no such directory: ${1:-.}"; exit 2; }
ref="${2:-HEAD}"
want=$(git rev-parse "$ref:examples/masrofy/ui.ruu" 2>/dev/null) \
  || { echo "::error::switch-tree-guard: cannot read examples/masrofy/ui.ruu at $ref"; exit 2; }
got=$(git hash-object examples/masrofy/ui.ruu 2>/dev/null)
if [ "$got" != "$want" ]; then
  echo "::error::examples/masrofy/ui.ruu is $got but $ref has $want, so the delivery tree does not carry the committed file"
  exit 1
fi
changed=$(git status --porcelain --untracked-files=no | awk '{print $2}' \
  | grep -vE '^compiler/backend/apk/wrapper/classes\.dex(\.java-sha256)?$' || true)
if [ -n "$changed" ]; then
  echo "::error::the delivery tree has tracked source changes after the diagnostic build: $changed"
  exit 1
fi
echo "switch-tree-guard: examples/masrofy/ui.ruu is the blob at $ref, and the only tracked changes are the wrapper dex build products"
