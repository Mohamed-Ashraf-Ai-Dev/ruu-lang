#!/bin/sh
# logstat's proof: one program, four backends, two report files that must be identical byte for
# byte, and a report whose numbers are checked against the log.
#
#   sh apps/logstat/proof.sh        (from the repository root; needs RUU_ZIG or zig on PATH)
set -eu

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
APP="$ROOT/apps/logstat"
WORK=${LOGSTAT_WORK:-/tmp/logstat-proof}
: "${RUU_ZIG:=$(command -v zig || true)}"
if [ -z "$RUU_ZIG" ]; then
  echo "proof: no zig. Set RUU_ZIG or put zig on PATH (docs/BACKENDS.md)." >&2
  exit 2
fi
export RUU_ZIG
rm -rf "$WORK"
mkdir -p "$WORK"
cd "$WORK"

echo "== 1. the log: 600 events over five routes, three broken lines"
node "$APP/make-log.mjs" > events.jsonl
echo "   $(wc -l < events.jsonl) lines, sha256 $(sha256sum events.jsonl | cut -d' ' -f1)"

echo "== 2. tests (interpreter)"
cd "$ROOT"
node bin/ruu.js test "$APP/logstat.ruu"

echo "== 3. build all four backends"
for b in js llvm wasm; do
  node bin/ruu.js build "$APP/logstat.ruu" --backend=$b --cap=args --fs-root="$WORK" --out="$WORK/b$b" >/dev/null
  echo "   $b built"
done
cd "$WORK"

echo "== 4. run it on all four backends"
node "$ROOT/bin/ruu.js" run "$APP/logstat.ruu" --cap=args --fs-root="$WORK" -- events.jsonl -o interp > interp.log
node bjs/program.mjs events.jsonl -o js > js.log
bllvm/program events.jsonl -o llvm > llvm.log
node bwasm/program.mjs events.jsonl -o wasm > wasm.log
echo "   four runs done"

echo "== 5. the two report files must be identical on all four"
for d in js llvm wasm; do
  cmp interp/report.txt "$d/report.txt" || { echo "   FAIL: report.txt differs on $d" >&2; exit 1; }
  cmp interp/report.json "$d/report.json" || { echo "   FAIL: report.json differs on $d" >&2; exit 1; }
  echo "   $d: report.txt and report.json identical to the interpreter's"
done
echo "   report.txt  sha256 $(sha256sum interp/report.txt | cut -d' ' -f1)"
echo "   report.json sha256 $(sha256sum interp/report.json | cut -d' ' -f1)"

echo "== 6. the numbers are the log's numbers, checked independently"
node -e '
const fs = require("fs");
const lines = fs.readFileSync("events.jsonl", "utf8").split("\n").filter((l) => l.trim() !== "");
let parsed = 0, bad = 0, errors = 0;
for (const line of lines) {
  let o;
  try { o = JSON.parse(line); } catch { bad++; continue; }
  if (typeof o.ts !== "string" || typeof o.route !== "string" || !Number.isInteger(o.status) || !Number.isInteger(o.ms)) { bad++; continue; }
  parsed++; if (o.status >= 500) errors++;
}
const report = JSON.parse(fs.readFileSync("interp/report.json", "utf8"));
const text = fs.readFileSync("interp/report.txt", "utf8");
const want = { lines: lines.length, parsed, skipped: bad, errors_5xx: errors };
let fail = 0;
for (const k of Object.keys(want)) {
  const got = report[k];
  const ok = got === want[k];
  if (!ok) fail++;
  console.log(`   ${ok ? "ok  " : "BAD "} ${k}: report ${got}, node counted ${want[k]}`);
}
const sum = report.routes.reduce((n, r) => n + r.count, 0);
const ok = sum === parsed;
if (!ok) fail++;
console.log(`   ${ok ? "ok  " : "BAD "} the per-route counts add up to the parsed lines (${sum})`);
if (!text.includes("lines " + lines.length)) { fail++; console.log("   BAD  the text report does not state the line count"); }
process.exit(fail === 0 ? 0 : 1);
' || exit 1

echo
echo "== 7. the text report"
cat interp/report.txt
echo
echo "logstat proof: PASS"
