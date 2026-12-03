#!/bin/sh
# SheenBidi 2.6 (https://github.com/Tehreer/SheenBidi) -> libsheenbidi-{host,android}.a
# run from this directory; requires RUU_ZIG env (path to zig binary)
set -e
Z=${RUU_ZIG:-zig}
mkdir -p obj obja
for f in Source/*.c; do
  o=obj/$(basename "$f" .c).o
  $Z cc -O2 -fPIC -IHeaders -ISource -c "$f" -o "$o"
  $Z cc -O2 -fPIC -target aarch64-linux-android -isystem shim -IHeaders -ISource -c "$f" -o "obja/$(basename "$f" .c).o"
done
rm -f libsheenbidi-host.a
$Z ar rcs libsheenbidi-host.a obj/*.o
rm -f libsheenbidi-android.a
$Z ar rcs libsheenbidi-android.a obja/*.o
rm -rf obj obja
