# bionic declarations, by hand

A C library built for `--target=aarch64-linux-android` or `x86_64-linux-android` needs the bionic
headers, and zig ships none for those triples: there is no `android` entry under its
`lib/libc/include/`, and a one-line file whose only content is `#include <stdlib.h>` fails with
`'stdlib.h' file not found` with or without `-ffreestanding`. The full measurement is in
`docs/C_ABI.md`.

So this directory declares the part of bionic that a portable C library actually includes:
`assert.h ctype.h dlfcn.h errno.h fcntl.h math.h stdio.h stdlib.h string.h sys/* time.h unistd.h
utime.h`. Every declaration is a promise that the symbol exists in the device's `libc.so` with that
signature; the archive leaves those symbols undefined and the loader resolves them, so nothing is
linked into the APK.

Compile an Android object with:

    zig cc -target aarch64-linux-android -ffreestanding -fno-sanitize=undefined \
            -isystem compiler/backend/vendor/bionic/include -c lib.c -o lib.o

`-ffreestanding` is not what makes the headers visible - it does not change the header search path.
`-isystem` on this directory is. `-fno-sanitize=undefined` is required: zig compiles C with UBSan in
Debug mode and no UBSan runtime exists for the Android targets.

WHAT THIS IS NOT: a libc. It is the declarations, and only the declarations, that the libraries in
`vendor/` have been proven to need. A C library that includes a header this set does not carry, or
that needs a structure layout the ABI does not share (`struct stat` is the usual one), needs that
header added here rather than a private copy in its own directory.
