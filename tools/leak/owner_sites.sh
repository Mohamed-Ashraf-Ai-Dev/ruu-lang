#!/bin/bash
# Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
# Which owner keeps what: build a fixture with --mode=debug, run it under the owner-site counter, and
# print blocks and bytes per owning function, biggest first, with the per-call rate beside it.
#   tools/leak/owner_sites.sh <tree> <fixture> <n>
# The counter is tools/leak/owner_sites.c. It needs addr2line, gcc and setarch: addresses are
# symbolized offline, so the shim itself needs no symbols and no -rdynamic, and ASLR is off so the
# program's load base is the constant below.
set -u
tree=${1:?tree}; fx=${2:?fixture}; n=${3:-200}
base=0x555555554000
d=$(mktemp -d /tmp/ownXXXXXX)
so=$d/own.so
gcc -shared -fPIC -O1 -o "$so" "$tree/tools/leak/owner_sites.c" -ldl || exit 1
export PATH=/tmp/fakezig:/tmp/ruu-zig/zig-x86_64-linux-0.17.1:$PATH RUU_ZIG=/tmp/fakezig/zig
export ZIG_GLOBAL_CACHE_DIR=/tmp/zigcache ZIG_LOCAL_CACHE_DIR=/tmp/zigcache HOME=/tmp/cleanhome
node "$tree/bin/ruu.js" build "$fx" --backend=llvm --mode=debug --cap=args --out="$d/o" >"$d/build.log" 2>&1 || { echo "BUILD-FAIL: $(tail -2 "$d/build.log")"; exit 1; }
setarch $(uname -m) -R env LD_PRELOAD="$so" "$d/o/program" "$n" 2>"$d/sites.txt" >"$d/out.txt"
echo "program said: $(head -1 "$d/out.txt")"
python3 - "$d/sites.txt" "$d/o/program" "$n" "$base" <<'PY'
import subprocess, sys
sites, prog, n, base = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4], 16)
NF = 8  # frames per bucket, matching g_bt in owner_sites.c
lines = [l.split() for l in open(sites) if l.startswith('OWNER')]
cache = {}
def name(a):
    if a not in cache:
        p = subprocess.run(['addr2line','-f','-C','-e',prog,hex(int(a,16)-base)],capture_output=True,text=True)
        cache[a] = p.stdout.splitlines()[0]
    return cache[a]
def clean(fn): return fn and fn != '??' and not fn.startswith('ruu_') and fn not in ('malloc','calloc','realloc','free')
res = {}
for l in lines:
    pick = None
    for t in range(2, 8):
        fn = name(l[1+t])
        if clean(fn): pick = fn; break
    pick = pick or '(no non-runtime frame)'
    # the dump is: OWNER, then one column per frame, then blocks and bytes
    r = res.setdefault(pick, [0, 0]); r[0] += int(l[1 + NF]); r[1] += int(l[2 + NF])
tb = sum(v[0] for v in res.values()); ty = sum(v[1] for v in res.values())
print(f"{'blocks':>8} {'bytes':>10} {'blk/call':>9} {'B/call':>9}  owner")
for fn, (b, y) in sorted(res.items(), key=lambda kv: -kv[1][1]):
    print(f"{b:8d} {y:10d} {b/n:9.2f} {y/n:9.1f}  {fn}")
print(f"TOTAL {tb} blocks / {ty} bytes live at n={n}")
PY
rm -rf "$d"
