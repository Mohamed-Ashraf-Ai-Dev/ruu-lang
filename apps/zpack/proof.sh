#!/bin/sh
# zpack's proof: build it, pack a real tree, get it back, and check the bytes three ways.
#
#   sh apps/zpack/proof.sh            (from the repository root; needs RUU_ZIG or zig on PATH)
#
# Every check prints what it compared and the script exits nonzero on the first failure, so a
# green run is the evidence and not a description of one.
set -eu

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
APP="$ROOT/apps/zpack"
WORK=${ZPACK_WORK:-/tmp/zpack-proof}
OUT="$WORK/build"
SRC="$WORK/src"
BACK="$WORK/back"
ARCHIVE="$WORK/tree.zp"

: "${RUU_ZIG:=$(command -v zig || true)}"
if [ -z "$RUU_ZIG" ]; then
  echo "proof: no zig. Set RUU_ZIG or put zig on PATH (docs/BACKENDS.md)." >&2
  exit 2
fi
export RUU_ZIG

MINIZ="$ROOT/compiler/backend/vendor/miniz/libminiz-host.a"
if [ ! -f "$MINIZ" ]; then
  echo "proof: building the vendored miniz archive"
  sh "$ROOT/compiler/backend/vendor/miniz/build.sh" >/dev/null
fi

echo "== 1. tests (interpreter, no C involved)"
cd "$ROOT"
node bin/ruu.js test "$APP/zpack.ruu"

echo "== 2. build (llvm, linked against miniz)"
node bin/ruu.js build "$APP/zpack.ruu" --backend=llvm --link="$MINIZ" --cap=args --out="$OUT" | tail -3
ZP="$OUT/program"

echo "== 3. a tree worth packing"
rm -rf "$SRC" "$BACK" "$ARCHIVE"
mkdir -p "$SRC/docs/deep" "$SRC/bin" "$SRC/عربي"
cp "$ROOT/docs/REFERENCE.md" "$ROOT/docs/STDLIB.md" "$SRC/docs/"
cp "$ROOT/examples/miniz-ffi/main.ruu" "$SRC/docs/deep/"
cp "$ROOT/tools/webharness/baselines/gfx-app-frame.png" "$SRC/bin/screen.png"
cp "$MINIZ" "$SRC/bin/"
printf 'مرحبا بالعالم\n' > "$SRC/عربي/نص.txt"
: > "$SRC/empty.txt"
# 1 MiB of a repeating pattern: compresses, and the uncompressed copy is the check
awk 'BEGIN { for (i = 0; i < 16384; i++) printf "ruu-0123456789-abcdefghij-" }' > "$SRC/bin/pattern.bin"
ls -lR "$SRC" | head -20

echo "== 4. pack, list, verify, unpack, and compare the trees"
cd "$WORK"
"$ZP" pack "$SRC" -o "$ARCHIVE"
"$ZP" list "$ARCHIVE"
"$ZP" verify "$ARCHIVE"
"$ZP" info "$ARCHIVE"
"$ZP" unpack "$ARCHIVE" -d "$BACK"
echo "-- diff -r of the source tree and the unpacked tree:"
if diff -r "$SRC" "$BACK"; then
  echo "   identical: $(find "$SRC" -type f | wc -l) files, $(du -sb "$SRC" | cut -f1) bytes"
else
  echo "   FAIL: the trees differ" >&2
  exit 1
fi

echo "== 5. an independent reader: node's zlib and node's sha256 over the same archive"
node "$APP/oracle.mjs" "$ARCHIVE"

echo "== 6. the digest has teeth: one flipped byte in the payload must fail verify"
cp "$ARCHIVE" "$WORK/tampered.zp"
# flip one byte of the first entry's payload: the last byte of the file is inside the last record
python3 - "$WORK/tampered.zp" <<'PY'
import sys
p = sys.argv[1]
b = bytearray(open(p, 'rb').read())
b[len(b) - 1] ^= 0xFF
open(p, 'wb').write(b)
PY
if "$ZP" verify "$WORK/tampered.zp" > "$WORK/tampered.log" 2>&1; then
  echo "   FAIL: a flipped byte verified" >&2
  cat "$WORK/tampered.log" >&2
  exit 1
else
  echo "   verify refused it, exit $?:"
  tail -2 "$WORK/tampered.log" | sed 's/^/   /'
fi

echo "== 7. the archive is deterministic: packing the same tree twice gives the same sha256"
"$ZP" pack "$SRC" -o "$WORK/again.zp" >/dev/null
A=$(sha256sum "$ARCHIVE" | cut -d' ' -f1)
B=$(sha256sum "$WORK/again.zp" | cut -d' ' -f1)
echo "   $A"
echo "   $B"
[ "$A" = "$B" ] || { echo "   FAIL: two packs of one tree differ" >&2; exit 1; }

echo
echo "zpack proof: PASS"
