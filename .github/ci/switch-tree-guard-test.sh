#!/bin/bash
# The controls for switch-tree-guard.sh: a guard nobody has watched refuse is decoration.
#
# Four cases in a scratch repo with the same paths as this one. Each prints the guard's own output, so a
# PASS here is the guard's words rather than a summary of them.
#   1. only the wrapper dex pair changed, as any APK build leaves them   -> passes
#   2. a third tracked file changed                                      -> refuses, naming it
#   3. ui.ruu modified in the working tree                               -> refuses on the hash
#   4. ui.ruu modified AND committed, so the status is clean             -> refuses on the hash against the ref
set -uo pipefail
GUARD=$(cd "$(dirname "$0")" && pwd)/switch-tree-guard.sh
[ -f "$GUARD" ] || { echo "::error::the guard is not beside this test"; exit 2; }
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
mkdir -p "$d/compiler/backend/apk/wrapper" "$d/examples/masrofy"
printf 'dex v1\n' > "$d/compiler/backend/apk/wrapper/classes.dex"
printf 'sha v1\n' > "$d/compiler/backend/apk/wrapper/classes.dex.java-sha256"
printf 'const PROF: bool = false;\n' > "$d/examples/masrofy/ui.ruu"
printf 'draw\n' > "$d/examples/masrofy/screens.ruu"
git -C "$d" init -q
git -C "$d" add -A
git -C "$d" -c user.email=t@t -c user.name=t commit -qm base
base=$(git -C "$d" rev-parse HEAD)

ran=0
FAILED=0
case_pass() { # name expected-exit setup-fn
  local name=$1 want=$2 fn=$3 out rc
  "$fn"
  out=$(bash "$GUARD" "$d" "$base" 2>&1); rc=$?
  echo "--- $name"
  echo "$out" | sed 's/^/    /'
  echo "    exit $rc"
  ran=$((ran + 1))
  if [ "$rc" = "$want" ]; then echo "PASS $name"; else echo "::error::FAIL $name: expected exit $want, got $rc"; FAILED=1; fi
}
reset_tree() {
  git -C "$d" checkout -q -- .
  printf 'dex v1\n' > "$d/compiler/backend/apk/wrapper/classes.dex"
  printf 'sha v1\n' > "$d/compiler/backend/apk/wrapper/classes.dex.java-sha256"
}
c1() { reset_tree; printf 'dex v2\n' > "$d/compiler/backend/apk/wrapper/classes.dex"; printf 'sha v2\n' > "$d/compiler/backend/apk/wrapper/classes.dex.java-sha256"; }
c2() { reset_tree; printf 'draw changed\n' > "$d/examples/masrofy/screens.ruu"; }
c3() { reset_tree; printf 'const PROF: bool = true;\n' > "$d/examples/masrofy/ui.ruu"; }
c4() { reset_tree; printf 'const PROF: bool = true;\n' > "$d/examples/masrofy/ui.ruu"; git -C "$d" -c user.email=t@t -c user.name=t commit -qam "a flip that a commit hides"; }
case_pass "the wrapper dex pair alone is allowed" 0 c1
case_pass "a third tracked file is refused and named" 1 c2
case_pass "a flipped ui.ruu in the working tree is refused" 1 c3
case_pass "a flipped ui.ruu committed into the checkout is refused" 1 c4
echo "switch-tree-guard-test: $ran ran, expected 4"
[ "$FAILED" = 0 ] || exit 1
echo "PASS switch-tree-guard: all four controls ran, and the three failures the guard exists for all refused"
