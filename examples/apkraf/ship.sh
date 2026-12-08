#!/usr/bin/env bash
# The one path an artifact takes out of this directory: build the APK, run the gates on the same
# tree, pack the source, print the receipt.
#
# Nothing ships by any other route. The order is the point - the APK is built first, gate.sh then
# judges the app's frames from the tree that built it, pack.sh writes the source zip and reads it
# back, and the zip is compared against the tree file by file so the app the gate passed is the app
# in the archive. Any failure stops the script, and there is then no artifact to hand over.
#
#   ./ship.sh /path/to/ship-dir
#
# Needs RUU_ZIG pointing at zig 0.17.1, node (RUU_NODE picks which one), and about a minute. Writes RECEIPT.txt beside the
# artifacts with the four numbers that go with them: gate exit, pack file count and bytes, the
# source zip's sha256, and the APK's sha256.
set -u
cd "$(dirname "$0")"
ROOT=$(cd ../.. && pwd)
OUT=${1:-/tmp/apkraf-ship}
ZIG=${RUU_ZIG:-}
NODE=${RUU_NODE:-node}

fail() { echo "SHIP FAILED: $*"; exit 1; }

[ -n "$ZIG" ] && [ -x "$ZIG" ] || fail "RUU_ZIG does not name an executable zig (got '${ZIG}')"
command -v "$NODE" >/dev/null 2>&1 || fail "no node at '$NODE' (RUU_NODE picks which one)"
mkdir -p "$OUT" || fail "cannot create $OUT"
rm -rf "$OUT/apk" "$OUT/gate" "$OUT/apkraf-app-source.zip" "$OUT/RECEIPT.txt"

# 1. The APK, from this tree, by the documented command and nothing else.
#
# This is `ruu build android` on purpose and it stays that way: the user only tests what that
# command itself builds, never a hand-built APK, so the artifact has to come out of it. If a
# wrapper or a convenience script ever produces something different, the command here is the one
# that counts and this line is not to be swapped for it.
echo "== build: apk"
( cd "$ROOT" && RUU_ZIG="$ZIG" "$NODE" bin/ruu.js build android examples/apkraf/main.ruu \
    --package=dev.raf.apkraf --name="APK Raf" --type=debug-apk --out="$OUT/apk" ) \
  > "$OUT/build.log" 2>&1 || { tail -20 "$OUT/build.log"; fail "the APK build failed, see $OUT/build.log"; }
APK_FOUND=$(ls "$OUT"/apk/*.apk 2>/dev/null | wc -l)
[ "$APK_FOUND" -eq 1 ] || fail "the build wrote $APK_FOUND APKs into $OUT/apk, expected exactly one: $(ls "$OUT"/apk/*.apk 2>/dev/null | tr '\n' ' ')"
APK=$(ls "$OUT"/apk/*.apk 2>/dev/null | head -1)
[ -n "$APK" ] && [ -s "$APK" ] || fail "the build reported success but wrote no APK into $OUT/apk"
# A file with .apk on the end is not an APK. The receipt quotes a sha256, and a sha of the wrong file
# is worse than no artifact: it certifies something nobody checked.
unzip -l "$APK" 2>/dev/null | grep -q 'AndroidManifest.xml' \
  || fail "$APK is not an APK (no AndroidManifest.xml inside it)"

# 2. The gates, on the tree that built it.
echo "== gate"
RUU_ZIG="$ZIG" RUU_GATE_OUT="$OUT/gate" bash ./gate.sh > "$OUT/gate.log" 2>&1
GATE_EXIT=$?
grep -E '^(ok|FAIL|GATE FAILED|all gates passed)' "$OUT/gate.log" || tail -20 "$OUT/gate.log"
[ "$GATE_EXIT" -eq 0 ] || fail "the gate is red (exit $GATE_EXIT); nothing ships past a red gate"
grep -q '^all gates passed$' "$OUT/gate.log" || fail "the gate exited 0 without saying 'all gates passed', so it judged nothing"

# 3. The source zip, and the read-back that proves the archive is the tree the gate passed.
#
# Two checks, two directions, and neither covers the other. pack.sh's own list check catches a tree
# file the packer dropped: it reads the archive and fails if a file the app needs is not in it.
# The comparison below catches a zip entry that is not on disk, or whose bytes differ from the tree.
# ship.sh alone cannot see a dropped file, because nothing here knows what the app needs; pack.sh
# alone cannot see a wrong byte, because it only asks whether a name is present. Remove one of them
# and half the archive goes unchecked.
echo "== pack"
ZIP="$OUT/apkraf-app-source.zip"
bash ./pack.sh "$ZIP" > "$OUT/pack.log" 2>&1 || { tail -20 "$OUT/pack.log"; fail "the packer is red, see $OUT/pack.log"; }
grep -q '^pack ok: ' "$OUT/pack.log" || fail "the packer exited 0 without saying 'pack ok'"
python3 - "$ZIP" "$PWD" <<'PY' || fail "the archive does not match the tree"
import sys, zipfile, hashlib, os
zip_path, here = sys.argv[1], sys.argv[2]
z = zipfile.ZipFile(zip_path)
bad = []
for n in z.namelist():
    data = z.read(n)
    disk = os.path.join(here, os.path.basename(n))
    if not os.path.exists(disk):
        bad.append(f"{n}: in the archive, not in the tree")
        continue
    if hashlib.sha256(data).hexdigest() != hashlib.sha256(open(disk, 'rb').read()).hexdigest():
        bad.append(f"{n}: bytes differ from the tree")
if bad:
    print("FAIL ship: " + "; ".join(bad))
    sys.exit(1)
print(f"ok   archive matches the tree, {len(z.namelist())} files")
PY

# 4. The receipt. The numbers are recomputed from the files, not taken from the steps that wrote
# them: a number a step reports about itself is the step's opinion. The receipt is the artifact's
# certificate, so an empty field is a failure and not a blank line - a sha256 that came out empty
# because sha256sum failed would certify nothing while the script still said SHIPPED.
APK_SHA=$(sha256sum "$APK" | cut -d' ' -f1) || fail "sha256sum failed on $APK"
APK_BYTES=$(stat -c %s "$APK") || fail "stat failed on $APK"
ZIP_SHA=$(sha256sum "$ZIP" | cut -d' ' -f1) || fail "sha256sum failed on $ZIP"
read -r PACK_FILES PACK_BYTES < <(python3 - "$ZIP" <<'PY'
import sys, zipfile, os
z = zipfile.ZipFile(sys.argv[1])
print(len(z.namelist()), os.path.getsize(sys.argv[1]))
PY
)
case "$GATE_EXIT" in ''|*[!0-9]*) fail "the gate exit came out as '$GATE_EXIT', which is not a number";; esac
for field in "apk sha256=$APK_SHA" "apk bytes=$APK_BYTES" "source zip sha256=$ZIP_SHA" "pack files=$PACK_FILES" "pack bytes=$PACK_BYTES"; do
  [ -n "${field#*=}" ] || fail "the receipt field '${field%%=*}' came out empty, so the receipt would certify nothing"
done
{
  echo "apkraf ship receipt"
  echo "gate exit          $GATE_EXIT"
  echo "pack               $PACK_FILES files, $PACK_BYTES bytes"
  echo "source zip sha256  $ZIP_SHA"
  echo "source zip         $ZIP"
  echo "apk sha256         $APK_SHA"
  echo "apk bytes          $APK_BYTES"
  echo "apk                $APK"
} | tee "$OUT/RECEIPT.txt"
echo
echo "SHIPPED: $OUT"
