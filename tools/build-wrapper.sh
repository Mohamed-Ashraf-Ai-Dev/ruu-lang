#!/bin/bash
# Rebuild compiler/backend/apk/wrapper/classes.dex from the Java in wrapper/dev/.
#
# The APK builder copies classes.dex into every APK byte for byte, so the dex IS the wrapper: a
# Java change that is not followed by this script ships nothing. That is exactly how an emulator
# run showed a menu with no autorun marker while the source said otherwise - the dex in the tree
# was older than the source.
#
# Needs a JDK (or ecj) and the Android SDK build-tools:
#   ANDROID_HOME=/path/to/sdk  RUU_ECJ=/path/ecj.jar  bash tools/build-wrapper.sh
#
# It prints the sha256 of the dex it wrote and the strings the caller cares about, so a build log
# shows whether the autorun code is really in the dex.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
wrap="$here/compiler/backend/apk/wrapper"
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
if [ -z "$sdk" ]; then
  for c in /tmp/apk/sdk "$HOME/Android/Sdk" /usr/local/lib/android/sdk; do
    if [ -d "$c" ]; then sdk=$c; break; fi
  done
fi
[ -n "$sdk" ] || { echo "no Android SDK: set ANDROID_HOME" >&2; exit 1; }
# The SDK is laid out differently from machine to machine (build-tools/, platforms/, or a flat
# android-NN/ per package), so find the two files that matter instead of assuming a layout.
androidjar=$(find "$sdk" -maxdepth 3 -name android.jar 2>/dev/null | sort -V | tail -1)
[ -f "$androidjar" ] || { echo "no android.jar under $sdk" >&2; exit 1; }
d8=$(find "$sdk" -maxdepth 3 -name d8 -type f 2>/dev/null | sort -V | tail -1)
[ -x "$d8" ] || { echo "no d8 under $sdk" >&2; exit 1; }
ecj=${RUU_ECJ:-}
if [ -z "$ecj" ]; then
  ecj=$(find "$sdk" -maxdepth 3 -name 'ecj*.jar' 2>/dev/null | head -1)
fi

cls=$(mktemp -d)
dex=$(mktemp -d)
trap 'rm -rf "$cls" "$dex"' EXIT

mapfile -t srcs < <(cd "$wrap" && find dev -name '*.java' | sort)
if command -v javac >/dev/null 2>&1; then
  javac -source 1.8 -target 1.8 -encoding UTF-8 -cp "$androidjar" -d "$cls" "${srcs[@]/#/$wrap/}"
elif [ -n "$ecj" ] && [ -f "$ecj" ]; then
  ( cd "$wrap" && java -jar "$ecj" -source 1.8 -target 1.8 -encoding UTF-8 -cp "$androidjar" -d "$cls" "${srcs[@]}" )
else
  echo "no Java compiler: install a JDK or set RUU_ECJ=/path/ecj.jar" >&2
  exit 1
fi

mapfile -t classes < <(find "$cls" -name '*.class')
"$d8" --release --min-api 24 --lib "$androidjar" --output "$dex" "${classes[@]}"
# RUU_DEX_OUT builds somewhere other than the tree: tests use it to compare a fresh build with
# the committed dex without touching it.
out=${RUU_DEX_OUT:-$wrap/classes.dex}
cp "$dex/classes.dex" "$out"
echo "wrote $out"
sha256sum "$out"
# Record which Java this dex was built from, as a content digest, next to the dex. The guard in
# tests/apk_wrapper_dex.test.js compares it, because an mtime comparison passes on every checkout:
# git stamps a whole tree within the same second, so it could never see a Java change that shipped
# the old dex. With RUU_DEX_OUT the tree is left alone, so the digest is only printed.
if command -v node >/dev/null 2>&1; then
  if [ -n "${RUU_DEX_OUT:-}" ]; then
    echo "source digest (not written, RUU_DEX_OUT is set): $(node "$here/tools/wrapper-src-digest.mjs")"
  else
    node "$here/tools/wrapper-src-digest.mjs" --write
  fi
else
  echo "no node: the wrapper source digest was not written; tests/apk_wrapper_dex.test.js will fail" >&2
fi
# The string list goes to a file first: under `set -o pipefail`, `strings | grep -q` fails when grep
# exits on the first match and strings takes SIGPIPE, which once reported a present string as missing.
strings "$out" > "$dex/strs.txt"
for s in ruu_mode autorun.txt "intent action="; do
  if grep -qF -- "$s" "$dex/strs.txt"; then echo "dex contains: $s"; else echo "dex MISSING: $s" >&2; exit 1; fi
done
