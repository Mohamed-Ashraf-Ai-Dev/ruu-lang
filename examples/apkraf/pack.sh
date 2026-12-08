#!/usr/bin/env bash
# The source zip that ships to the user, and the check that keeps the gate out of it.
#
# The harness programs and gate.sh sit next to the app because the CI gate builds them from this
# directory (the apkraf-gate job in .github/workflows/ci.yml). They are not part of the app: the zip
# is what the user reads and what someone else would build from, so they do not go in it. A boundary
# nobody tests moves, so this script packs an explicit list and then reads the archive back to prove
# nothing else is inside. Exit non-zero and it is not shipped.
#
#   ./pack.sh                  writes ./apkraf-app-source.zip
#   ./pack.sh /path/out.zip    writes there
set -u
cd "$(dirname "$0")"
ROOT=$(cd ../.. && pwd)
OUT=${1:-$PWD/apkraf-app-source.zip}

# The whole shipped set, by name. The app and what someone needs to build it, and nothing else: a
# new harness file cannot slip in by being new, because it is not on this list.
SHIP=(app.ruu main.ruu ruu.json ruu.lock README.md BUILD-LOG.txt icon.png font_data.ruu font_plex.ruu repro.ruu)

# Belt and braces for the read-back below: whatever ends up in the archive, these never ship.
NEVER=(gate.sh pack.sh host_phases.ruu host_shots.ruu host_theme_assert.ruu host_darkcheck.ruu)

fail=0
for f in "${SHIP[@]}"; do
  [ -f "$f" ] || { echo "FAIL pack: $f is missing from the source directory, so the zip would not build"; fail=1; }
done
[ "$fail" = 0 ] || exit 1

rm -f "$OUT"
python3 - "$ROOT" "$OUT" "$PWD" "${SHIP[@]}" <<'PY'
import os, sys, zipfile
root, out, here = sys.argv[1], sys.argv[2], sys.argv[3]
ship = sys.argv[4:]
prefix = os.path.relpath(here, root).replace(os.sep, '/')
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for n in ship:
        info = zipfile.ZipInfo(f"{prefix}/{n}", date_time=(2026, 12, 8, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = (0o644 & 0xFFFF) << 16
        with open(os.path.join(here, n), 'rb') as fh:
            z.writestr(info, fh.read())
print(f"wrote {out} from {prefix}/ ({len(ship)} files)")
PY
[ $? -eq 0 ] || { echo "FAIL pack: the zip was not written"; exit 1; }

# The check reads the archive, not the directory: the directory is what the list was supposed to
# filter and the archive is what the user gets. A file inside that is not on the list fails it, and
# so does any harness name at all, so a future harness cannot ship by being added to the list.
#
# This is one of two checks and it does not replace the other. This one asks whether every file the
# app needs is present, so it catches a file the packer dropped. It cannot see a wrong byte, because
# it never looks at the contents. ship.sh's read-back compares every entry against the tree and
# catches that, but it knows nothing about what the app needs, so it cannot catch a missing file.
# Keep both: deleting either leaves half the archive unchecked.
# The counts are passed in rather than sliced out of the argument list: a check that hardcodes how
# long the shipped list is reads the wrong arguments the moment someone adds a file to it, and then
# it fails over a file that is fine instead of the one that is not.
python3 - "$OUT" "${#SHIP[@]}" "${SHIP[@]}" "${NEVER[@]}" <<'PY'
import sys, zipfile, hashlib, os
out, nship = sys.argv[1], int(sys.argv[2])
ship = set(sys.argv[3:3 + nship])
never = set(sys.argv[3 + nship:])
z = zipfile.ZipFile(out)
inside = sorted(z.namelist())
base = {os.path.basename(n) for n in inside}
data = open(out, 'rb').read()
print(f"{len(inside)} files, {len(data)} bytes, sha256 {hashlib.sha256(data).hexdigest()}")
for n in inside:
    print(f"  {n}")
bad = sorted(never & base)
stray = sorted(base - ship)
harness = sorted(n for n in base if n.startswith('host_'))
if bad or stray or harness:
    if bad:
        print("FAIL pack: the zip carries files that must never ship: " + ", ".join(bad))
    if stray:
        print("FAIL pack: the zip carries files that are not on the shipped list: " + ", ".join(stray))
    if harness:
        print("FAIL pack: the zip carries harness programs: " + ", ".join(harness))
    sys.exit(1)
missing = sorted(ship - base)
if missing:
    print("FAIL pack: the shipped list names files the zip does not contain: " + ", ".join(missing))
    sys.exit(1)
print("ok   pack: the archive is the app and nothing else - no gate, no harness program")
PY
[ $? -eq 0 ] || { echo "PACK FAILED"; exit 1; }
echo "pack ok: $OUT"
