# One bionic declaration set, shared by every vendored C library

zig ships no bionic headers. Its `lib/libc/include/` carries freebsd, linux-gnu, linux-musl,
netbsd, openbsd, windows and generic sets, and `ls | grep -ci android` is 0 - so a C file that says
`#include <stdlib.h>` for an `aarch64-linux-android` target fails on the first line, with or without
`-ffreestanding` (that flag changes the language rules, not the header search path).

The vendored libraries worked around it by hand-declaring the libc they use, once per library:
SQLite had 18 headers here, miniz 4, BearSSL 2. The four miniz files were byte-identical to
SQLite's, and BearSSL's two were a subset. So this directory is that set, written once:

    assert.h  ctype.h  dlfcn.h  errno.h  fcntl.h  math.h  stdio.h  stdlib.h  string.h
    time.h  unistd.h  utime.h  sys/file.h  sys/ioctl.h  sys/mman.h  sys/param.h  sys/stat.h
    sys/time.h  sys/types.h

18 names, 509 lines, declaring the bionic ABI by hand. Every symbol is left undefined in the
archive: the device's `libc.so` resolves it at load, which is why an APK carries no libc of its
own. The layouts that matter are asserted where they are declared (`struct stat`, `struct
timespec`), because a wrong layout is not a link error - it is a corrupt read at run time.

## Building a C library for Android against it

    zig cc -target aarch64-linux-android -ffreestanding -fno-sanitize=undefined \
      -isystem <ruu>/compiler/backend/vendor/bionic/include -c mylib.c -o mylib.o
    zig ar rcs libmylib.a mylib.o
    ruu build prog.ruu --backend=llvm --target=aarch64-linux-android --link=libmylib.a

The `-fno-sanitize=undefined` is not optional: `zig cc` compiles C in Debug mode with UBSan, and
there is no UBSan runtime for the Android target, so a library built without the flag carries
`__ubsan_handle_*` references the device's linker cannot resolve.

## What this makes possible, and what it does not

A C library whose needs fit these 18 names builds for Android without an SDK: SQLite, miniz, stb,
BearSSL and PCRE2 all do. That is most portable C.

It is not every C library. A library that includes a header outside this set, or that needs a
declaration only a real NDK sysroot carries, still needs one:
`--sysroot=<ndk>/toolchains/llvm/prebuilt/<host>/sysroot` supplies the real bionic headers, and an
APK built that way still carries no libc of its own. The honest sentence, and the one in
docs/C_ABI.md: Ruu can bind a C library built against bionic declarations or an NDK sysroot; it
cannot yet take an arbitrary C library's build as it stands.
