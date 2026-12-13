# A CMake toolchain file for an Android target with no NDK: zig cc as the compiler, the shared
# bionic declarations as the libc, and nothing else. Use it with
#
#   cmake <src> -DCMAKE_TOOLCHAIN_FILE=<ruu>/tools/android-cmake/android-toolchain.cmake \
#     -DCMAKE_C_BYTE_ORDER=LITTLE_ENDIAN ...
#
# Three settings are the whole trick, and each has a reason:
#
# - CMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY: a configure step compiles AND LINKS a test
#   executable by default. There is no libc to link one against for this target - that is the
#   premise of the whole exercise - so every check would fail. This tells CMake to compile without
#   linking.
# - CMAKE_C_BYTE_ORDER: CMake's TestBigEndian (and anything else that asks) tries to RUN a
#   cross-compiled binary. Naming the byte order takes the modern path and skips the run.
# - CMAKE_AR / CMAKE_RANLIB: the host tools. Pointing CMAKE_AR at zig makes CMake invoke
#   `zig qc`, which is not a zig command; `zig ar` exists but CMake's archive rule cannot spell it.
set(CMAKE_SYSTEM_NAME Generic)
set(CMAKE_SYSTEM_PROCESSOR aarch64)
set(CMAKE_C_COMPILER $ENV{CMAKE_ANDROID_ZIG_CC})
set(CMAKE_C_COMPILER_WORKS 1)
set(CMAKE_C_ABI_COMPILED 1)
set(CMAKE_TRY_COMPILE_TARGET_TYPE STATIC_LIBRARY)
set(CMAKE_C_BYTE_ORDER LITTLE_ENDIAN)
set(CMAKE_AR /usr/bin/ar)
set(CMAKE_RANLIB /usr/bin/ranlib)
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
