#!/bin/sh
# probe's proof: a real local server, a real https host, two backends, and an exit code that means
# something.
#
#   sh apps/probe/proof.sh        (from the repository root; needs RUU_ZIG or zig on PATH, and
#                                  outbound https to example.com for the TLS leg)
set -eu

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
APP="$ROOT/apps/probe"
WORK=${PROBE_WORK:-/tmp/probe-proof}
: "${RUU_ZIG:=$(command -v zig || true)}"
if [ -z "$RUU_ZIG" ]; then
  echo "proof: no zig. Set RUU_ZIG or put zig on PATH (docs/BACKENDS.md)." >&2
  exit 2
fi
export RUU_ZIG
rm -rf "$WORK"
mkdir -p "$WORK"
cd "$WORK"

cat > server.mjs <<'EOF'
import { createServer } from 'node:http';
const server = createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok\n'); }
  else if (req.url === '/missing') { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not here\n'); }
  else if (req.url === '/version') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"name":"ruu","version":"1.1.0"}\n'); }
  else { res.writeHead(500); res.end('boom\n'); }
});
server.listen(8123, '127.0.0.1', () => console.log('listening on 127.0.0.1:8123'));
EOF

cat > targets.json <<'EOF'
[
  {"name":"health","url":"http://127.0.0.1:8123/health","status":200,"contains":"ok"},
  {"name":"missing","url":"http://127.0.0.1:8123/missing","status":404,"contains":"not here"},
  {"name":"version","url":"http://127.0.0.1:8123/version","status":200,"contains":"\"version\":\"1.1.0\""},
  {"name":"example","url":"https://example.com/","status":200,"contains":"Example Domain"}
]
EOF

cat > targets-bad.json <<'EOF'
[
  {"name":"health","url":"http://127.0.0.1:8123/health","status":200,"contains":"ok"},
  {"name":"wrong-status","url":"http://127.0.0.1:8123/missing","status":200}
]
EOF

echo "== 1. tests (interpreter, no socket)"
cd "$ROOT"
node bin/ruu.js test "$APP/probe.ruu"

echo "== 2. build for llvm and js (the two backends with sockets)"
node bin/ruu.js build "$APP/probe.ruu" --backend=llvm --cap=args --net-allow=127.0.0.1,example.com --fs-root="$WORK" --out="$WORK/bllvm" >/dev/null
node bin/ruu.js build "$APP/probe.ruu" --backend=js --cap=args --net-allow=127.0.0.1,example.com --fs-root="$WORK" --out="$WORK/bjs" >/dev/null
echo "   both built"

echo "== 3. wasm refuses the network leg by name (this cell is untested, not green)"
cd "$WORK"
if node "$ROOT/bin/ruu.js" build "$APP/probe.ruu" --backend=wasm --cap=args --net-allow=127.0.0.1 --fs-root="$WORK" --out="$WORK/bwasm" > wasm.log 2>&1; then
  echo "   FAIL: wasm built a program that calls net::" >&2
  exit 1
else
  echo "   refused: $(grep -o "net:: needs sockets[^\"]*" wasm.log | head -1)"
fi

echo "== 4. a real server, and a real https host"
node server.mjs & SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
sleep 1
echo "-- llvm:"
./bllvm/program targets.json -o out-llvm || { echo "   FAIL: the llvm run failed" >&2; exit 1; }
echo "-- js:"
node bjs/program.mjs targets.json -o out-js || { echo "   FAIL: the js run failed" >&2; exit 1; }

echo "== 5. the two backends agree on every body digest"
for name in health missing version example; do
  a=$(node -e "const r=require('$WORK/out-llvm/report.json');console.log(r.checks.find(c=>c.name==='$name').sha256)")
  b=$(node -e "const r=require('$WORK/out-js/report.json');console.log(r.checks.find(c=>c.name==='$name').sha256)")
  [ "$a" = "$b" ] || { echo "   FAIL: $name differs between llvm and js" >&2; exit 1; }
  echo "   $name: $a"
done

echo "== 6. the https body is the body curl gets, checked outside Ruu"
GOT=$(node -e "const r=require('$WORK/out-llvm/report.json');console.log(r.checks.find(c=>c.name==='example').sha256)")
WANT=$(curl -s https://example.com/ | sha256sum | cut -d' ' -f1)
echo "   probe: $GOT"
echo "   curl : $WANT"
[ "$GOT" = "$WANT" ] || { echo "   FAIL: the body probe read is not the body curl reads" >&2; exit 1; }

echo "== 7. a failing target fails the run"
if ./bllvm/program targets-bad.json -o out-bad > bad.log 2>&1; then
  echo "   FAIL: a wrong status exited 0" >&2
  exit 1
else
  echo "   exit $?: $(grep -o 'probe::failed: [^ ]* of [0-9]* targets failed' bad.log | head -1)"
fi

echo
echo "probe proof: PASS"
