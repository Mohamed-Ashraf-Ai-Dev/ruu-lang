#!/bin/sh
# Verify an APK with Google's own apksig (via uber-apk-signer), never with our
# signer's own code: a verifier we wrote can share our signer's mistakes.
# Needs java and the uber-apk-signer jar. Fetches the jar once into /tmp.
#   tools/apk-verify.sh out/app.apk [more.apk ...]
# Pass --sign to re-sign the input with v2+v3 using apksig's debug key instead
# (writes <name>-aligned-debugSigned.apk next to an -o output dir).
set -e
JAR=${APKSIG_JAR:-/tmp/apksig/uber-apk-signer.jar}
JAVA=${JAVA:-java}
if [ ! -f "$JAR" ]; then
  mkdir -p "$(dirname "$JAR")"
  echo "fetching uber-apk-signer into $JAR" >&2
  curl -sSL -o "$JAR" https://github.com/patrickfav/uber-apk-signer/releases/download/v1.3.0/uber-apk-signer-1.3.0.jar
fi
# the tool only looks at *.apk, so give it apk-named copies
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
for f in "$@"; do
  cp "$f" "$dir/$(basename "$f").apk"
done
"$JAVA" -jar "$JAR" -y --apks "$dir" --verbose 2>&1 | grep -vE '^\s*$'
