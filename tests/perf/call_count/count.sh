#!/bin/bash
# Calls per runtime helper for one built program, by relinking its own program.o with -Wl,--wrap.
# No PMU, no disassembly, no loop identification, no rebuild: the object the build produced is
# relinked against wrappers that increment a counter and call the real function.
#
#   tests/perf/call_count/count.sh <program.o> <ruu_rt.o> [extra link objects/archives...]
#
# The build prints its own link line ("ruu: link: cc ... program.o <ruu_rt.o> <link args> -o program"),
# and those are the arguments to pass here, in that order. Counters print from a destructor on stderr.
# A helper that never executes reports 0, and that is the point: a relocation in a function is not an
# execution. The control that the mechanism is live is ruu_rt_free, ruu_rt_concat and ruu_rt_alloc
# being nonzero in any program that allocates.
#
# Example, the graphics benchmark (924,500 pixels): ruu_rt_neg=924500 before the unary-minus fix and
# 0 after, with the benchmark 22.71 ms -> 12.84 ms.
set -euo pipefail
obj=${1:?usage: count.sh <program.o> <ruu_rt.o|-> [extra link args...]}; shift
rt=${1:?usage: count.sh <program.o> <ruu_rt.o|-> [extra link args...]}; shift
# "-" picks the runtime object that links: a test does not know the cache key of the flags it built
# with, and asking it to compute one would be a second implementation of the key. Every candidate is
# tried and the first that links wins; a wrong object fails on an undefined symbol, loudly.
if [ "$rt" = "-" ]; then
  cands=("$HOME"/.cache/ruu/rt/*/ruu_rt.o)
  [ -e "${cands[0]}" ] || { echo "count.sh: no runtime object in ~/.cache/ruu/rt; build something first" >&2; exit 2; }
  # The runtime object for a build that touched img:: or another vendored library references that
  # library, and the build's own link line carries it. In auto mode every vendored archive is
  # offered too: an archive nothing needs is ignored by the linker, and a missing one is the error
  # this avoids.
  for a in "$HOME"/.cache/ruu/vendor/*/*-host.a; do [ -e "$a" ] && set -- "$@" "$a"; done
else
  cands=("$rt")
fi
here=$(cd "$(dirname "$0")" && pwd)
zig=${RUU_ZIG:-zig}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
"$zig" cc -O2 -c "$here/wrap.c" -o "$work/wrap.o"
wraps=()
for s in ruu_rt_neg ruu_rt_intop ruu_rt_check_index ruu_rt_cast ruu_rt_free ruu_rt_concat ruu_rt_alloc __tls_get_addr; do
  wraps+=("-Wl,--wrap=$s")
done
for cand in "${cands[@]}"; do
  if "$zig" cc -pie -Wl,-z,relro -Wl,-z,now -Wl,-z,noexecstack "${wraps[@]}" \
       "$obj" "$work/wrap.o" "$cand" "$@" -o "$work/program" 2>"$work/link.err"; then
    "$work/program"
    exit $?
  fi
done
echo "count.sh: no runtime object linked; last error:" >&2
cat "$work/link.err" >&2
exit 1
