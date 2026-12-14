# C ABI, step 1: scalar calls into static C libraries

    extern "C" fn mylib_add(a: int32, b: int32) -> int32;
    fn main() { unsafe { print("{mylib_add(40, 2)}"); } }

    ruu build prog.ruu --backend=llvm --link=/path/libmylib.a

## Rules
- Parameter and return types: bool, int8..int64, uint8..uint64, float32, float64, unit
  (return only), `string` (a parameter), and `owned string` or `borrowed string` (a return). A `string` parameter is passed as two C arguments:
  `const char* ptr` and a byte length (`int64_t` on 64-bit targets, `int32_t` on 32-bit
  ones). Ruu strings never contain NUL, and the C side must not keep the pointer after the
  call returns.
- A string return must say who owns the pointer, because the compiler cannot prove it:
  `-> owned string` or `-> borrowed string`. A bare `-> string` is refused at build
  (E0901), and the refusal names both spellings.
  - `-> owned string`: the C function returns a NUL-terminated `char*` allocated with the C
    library's own allocator, and Ruu adopts the buffer as the string and frees it with
    `free()`. The C side must not keep, reuse or free the pointer after the call. Return an
    allocated empty string for the empty result. Build the C library with the same toolchain
    as the program (the same `zig cc -target`), so both sides share one allocator.
  - `-> borrowed string`: the pointer belongs to the library - a static buffer, an interned
    constant, a field of one of its own records - and Ruu copies the bytes into a string of
    its own and never frees the C pointer. This is the shape of every standard getter:
    `sqlite3_libversion`, `sqlite3_errmsg`, `sqlite3_column_text`, `zlibVersion`, `strerror`,
    `getenv`. Adopting one of those is exit 134 in the allocator, so the declaration has to
    say `owned` before Ruu will free anything.
  - Both spellings search for the terminator with a bound: `RUU_C_STRLEN_CAP` bytes, default
    64 MB, set in the environment at process start. A buffer with no terminator inside the cap
    is a located `[extern]` trap instead of an unbounded read, and a NULL return is a located
    `[extern]` trap, like a bool that is not 0 or 1.
  - Neither spelling carries a length, so a return that can contain a NUL byte inside its bytes
    is still truncated at the first NUL - silently, exit 0, with a string one byte long where the
    library returned four. That is the contract of a string, not a bug, and it is why a payload
    that can hold a zero is declared `-> owned bytes(len)` or `-> borrowed bytes(len)`, where
    `len` names an `&mut int64` parameter of the same declaration that the library writes the
    count into: the copy takes exactly that count, never strlen, so "A\0BC" arrives as four
    bytes. A NULL return is an empty block when the length is zero and a located `[extern]` trap
    when it is not, and a negative length is a located trap too. The pair that proves the two
    spellings behave differently - one C function returning "A\0BC", declared both ways - is
    `tests/c_abi.test.js`, "an &mut int64 out parameter and a bytes(len) return carry binary data
    whole".
- A `cstr` parameter is ONE NUL-terminated pointer - the C side's own string shape - so
  `sqlite3_complete(sql: cstr)` pushes exactly the one argument the C side reads, where a `string`
  parameter would push a pointer and a byte length. Any Ruu string can be passed: on the native
  backend, which is the only backend that compiles `extern "C"`, a string cannot hold a NUL - every
  route that could introduce one refuses it (a literal, `fs::read_text`, `io`, `json`,
  `binary::to_utf8`), and the rest build from strings that are already NUL-free. So the pointer a Ruu
  string holds is the pointer C gets, with no copy and no scan. The interpreter and js backends do
  hold NUL bytes in strings, which is why this is a statement about the backend and not about the
  language: `tests/nul_entry_points_native.test.js` is the test that keeps it true. `cstr` is a
  parameter shape only: as a return it resolves to a string and hits the ownership rule below,
  because a returned `const char*` still has to say who owns it, and anywhere else - a Ruu
  function's parameter, a local's type, a callback's parameter - it is refused by E0901, because
  there is no C side there to read the one pointer. A shape that typechecked and then died in the
  backend as "unknown" taught the wrong rule; the refusal names it.
- An out parameter: `&mut int64` (or `&int64`) crosses as a C `int64_t*`. The argument must be a
  mutable local, and the local IS the slot C writes: there is no copy back, so there is no window
  where the two disagree. The write is unconditional on the normal return path - a C function that
  does not write leaves the local as it was, and one that writes on an error path has already
  written. `let` is refused (E0300), the same local twice in one call is refused (E0702), and a
  live shared borrow at the call is refused (E0702): those are the language's own borrow rules
  reaching the boundary, not a special case for C. A struct field or a Vec element is not an out
  parameter yet and is refused at build with a message that names it - only a local is wired,
  because a field lives inside a block the call itself can move, grow or free.
- A `bytes` parameter crosses like a `string` one, pointer and byte length, but the length is the
  block's own and not a strlen, so a payload with NUL bytes arrives whole. An empty block passes a
  valid pointer with a length of 0, never a null: libraries that assert or memcpy on the pointer do
  not all accept a null even at length zero, and the binding author should not have to find out.
- A C function that takes the buffer and its length as SEPARATE arguments - zlib's
  `compress(Bytef *dest, uLongf *destLen, const Bytef *source, uLong sourceLen)`, `read`, `write` -
  is written `bytes(len)` on the parameter: ONE pointer, with the count in the parameter named
  `len`. That parameter must be in the same declaration: `&mut int64` when the C side writes the
  count (`destLen`), a plain `int64` when it only reads one (`sourceLen`). The buffer is Ruu's own
  block, not a copy, so what C writes through the pointer is visible to the program when the call
  returns. WHICH OF THE TWO FORMS IS NOT A STYLE CHOICE: with a plain `int64` the count cannot come
  back, because the C side receives a copy of the value and writes its answer into that copy. A
  declaration of a function that writes the length - zlib's `compress` and `uncompress`, any
  `read`/`write` - with a plain `int64` compiles, returns 0, and leaves the caller believing the
  output is as long as the input. Use `&mut int64` for every count the callee writes. The compiler
  cannot see the C signature, so this is the one part of the shape that is a rule rather than a
  check. This is the mirror of the return shape below - `bytes(len)` means the count lives in the
  parameter named `len` on either side of the arrow - and it exists because a bare `bytes` parameter
  pushes a pointer AND a length, which shifts every argument after it when the callee takes the
  pointer alone. A `bytes(len)` outside an `extern "C"` declaration is refused by E0901.
- C cannot take a `Vec<uint8>`: use `bytes`. Every buffer shape above is a `bytes` - a bare `bytes`
  parameter (pointer and length), a `bytes(len)` parameter (one pointer, the count named), and a
  `bytes(len)` return. `&Vec<uint8>`, `&mut Vec<uint8>` and `Vec<uint8>` are all refused by E0901,
  and a `Vec<uint8>` has no conversion to `bytes`, so a program that holds its buffer in a Vec
  cannot lend it to C at all - it has to build a `bytes` (`binary::zero(n)` is the usual way) and
  keep the row, the image or the payload there. This is a limit of the shape rather than a missing
  feature: one buffer type crosses, and it is the one whose length the language already carries.
- A buffer return must carry its length: `-> owned bytes(len)` or `-> borrowed bytes(len)`, where
  `len` names an `&int64` parameter of the same declaration that the C side writes the byte count
  into. A bare `-> bytes` is refused, because a `char*` carries no length and, unlike `string`, it
  cannot fall back on a NUL terminator. The copy takes exactly the length C wrote, never strlen.
  The ABI carries that parameter's POSITION, not its name: the call site knows the declaration's
  order, and the caller's local has a name of its own. A negative length, and a null pointer with a
  non-zero length, are located `[extern]` traps before any block is built; a null with length 0 is
  a legitimate empty result.
- A `string` return still truncates at the first NUL byte, and always will, because a Ruu string
  cannot hold one: the bytes after it are lost silently, with exit 0. Use `bytes` whenever the
  payload may contain a NUL - compressed data, a hash, an image, a protobuf, anything that is not
  text. `bytes` is not "the safer string"; it is the one that carries a length.
- A real binding usually needs the other half too: a handle, the opaque pointer a library hands
  out and takes back. See [Handles](#handles-opaque-c-types).

- A callback parameter is a top-level `fn` with 0 to 3 parameters, each bool, a fixed-width
  integer, float32, float64 or string, returning unit or one of those scalars (no string
  result). It crosses as a plain C function pointer through a small generated thunk; a
  callback string parameter arrives on the C side as (`const char*`, byte length) and the
  buffer need not be NUL-terminated: the thunk copies it into an owned, NUL-terminated
  Ruu string before the callback runs, so the callback may keep it. A NULL pointer with a
  nonzero length, and a NUL byte inside the string, are located `[extern]` traps, as is a
  bool parameter or struct bool field that is not 0 or 1 (the same rule as a bool
  result). Closures and method values cannot cross (a C call has no environment slot);
  passing one is a located error. A trap inside the callback ends the program like any
  other trap; C must not keep calling a thunk after the Ruu program has exited.
- A struct parameter or result crosses BY VALUE in C layout when every field is a scalar
  (bool, a fixed-width integer, float32 or float64): the C side declares the same fields in
  the same order (bool as `unsigned char`), and LLVM lays the value out the way the target's
  C ABI passes it. Strings, Vec, generics and nested aggregates are refused, as are structs
  the program never declares. The C side never sees a Ruu pointer for these.
- Vec, Result, secrets and raw pointers stay refused (located E0901).
- A bool is one byte on the C side. A C function that returns anything but 0 or 1 traps
  (`[extern]`), the call site is named.
- Every use of an extern "C" function must be inside `unsafe { }` (E0310): foreign code can
  corrupt memory or abort.
- Integers are cut to their C width at the call (sign or zero extended back on return); the
  narrow ones carry the signext/zeroext attributes the C ABI expects.
- Use fixed-width types in bindings. C `long`, `size_t` and `char` have no portable Ruu
  spelling on purpose; bind them to the width of your target.


## Handles: opaque C types

Most C libraries hand out handles - a `sqlite3*`, a `ggml_context*` - and take them back. A handle
crosses as a foreign opaque type and a raw pointer to it. Declare the type once, with no body, and
the pointer follows:

    extern "C" type sqlite3;
    extern "C" type sqlite3_stmt;

A `*T` is one pointer word the language does not own: it is never allocated, freed, moved or
reported by the allocator, so a handle cannot leak or be double-freed by Ruu. It is a value the C
library created and the C library destroys, and the only thing Ruu does with it is carry it from
one call to the next.

The type is nominal: `*sqlite3` and `*sqlite3_stmt` are different types, and the only conversions
are `none`, which is a handle's null, and `as int64`, which is its address for a log line or a
comparison. A number cannot become a pointer, so a program cannot invent one, and two foreign
types are never the same type. Formatting a handle is refused (`E0303`): a handle is an address,
not text, and `handle as int64` is the audited way to get a number out of it.

There is no dereference and no pointer arithmetic on a `*T`. Ruu code cannot read through a
handle, and cannot walk one, so read what a handle refers to with the library's own accessor
functions (`sqlite3_column_int64`, not a struct offset).

A handle cannot be a struct field, a Ruu function's parameter or a Ruu function's result. It is
declared, received through an `&mut *T` parameter, and passed to the next C call, and that is all:
a library that hands a handle back inside one of its own structs still needs that library's
accessor functions, and a program that wants to keep a handle somewhere other than a local has to
keep it in a local.

A `const char*` parameter is declared `cstr`, one NUL-terminated pointer, and `string` keeps its
(pointer, byte length) shape for the C functions that take a buffer and a length; a Ruu string is
already NUL-terminated and NUL-free, so a `cstr` argument is passed as the pointer the program
already holds, with no copy and no scan.

    extern "C" type sqlite3;
    extern "C" type sqlite3_stmt;

    extern "C" fn sqlite3_open(filename: cstr, db: &mut *sqlite3) -> int32;
    extern "C" fn sqlite3_prepare_v2(db: *sqlite3, sql: cstr, n: int32,
                                     st: &mut *sqlite3_stmt, tail: *int8) -> int32;
    extern "C" fn sqlite3_step(st: *sqlite3_stmt) -> int32;
    extern "C" fn sqlite3_column_int64(st: *sqlite3_stmt, i: int32) -> int64;
    extern "C" fn sqlite3_finalize(st: *sqlite3_stmt) -> int32;
    extern "C" fn sqlite3_close(db: *sqlite3) -> int32;

    unsafe {
      var db: *sqlite3 = none;
      if sqlite3_open(":memory:", &mut db) != 0 { return; }
      var st: *sqlite3_stmt = none;
      if sqlite3_prepare_v2(db, "select 40+2", -1, &mut st, none) == 0 {
        if sqlite3_step(st) == 100 { print("{sqlite3_column_int64(st, 0)}"); }
      }
      print("{sqlite3_finalize(st)}");
      print("{sqlite3_close(db)}");
    }

Six declarations, zero lines of C, and the vendored SQLite amalgamation as the only library.
tests/c_abi_opaque_handle.test.js, which lands with the handle patch itself, builds exactly this and prints 42.

## Linking
- `--link=<path>` is repeatable and explicit: static archives (`.a`) or objects (`.o`) for the
  target you build for. Nothing is searched for. The build output lists the linked libraries,
  in order. A missing file, or an extern whose symbol no library (and no libc) provides, is a
  located error, not raw linker output.
- Backends: llvm native (host, linux, aarch64-linux, armv7-linux, windows) and
  `--target=aarch64-linux-android` (linked into the shared object; keep the JNI entry as the
  Java bridge). `ruu run`, `--backend=js` and `--backend=wasm` refuse extern "C" with a
  located error: they cannot call C libraries. `--link` with a non-llvm backend is an error.

## Step 2: a library chosen at run time (dlopen)

The static path above needs the library at link time. The `ffi::` natives load one while the
program runs (docs/STDLIB.md, section ffi):

    unsafe {
      let h = ffi::open("/path/libt.so");            // Result<int64>: a handle
      let p = ffi::sym(core::unwrap_or(&h, 0), "t_add");   // Result<int64>: an address
      let args: Vec<int64> = Vec::from([40, 2]);
      let r = ffi::call_i64(core::unwrap_or(&p, 0), &args);  // Result<int64>
      ffi::close(core::unwrap_or(&h, 0));
    }

- Two call shapes, both with up to six arguments (the register-argument count on x86-64 and
  AArch64): `int64` in and `int64` out, or `float64` in and `float64` out. A C function with
  narrower integers or `float32` sees the low bits of the same register, which is how those
  ABIs pass them; mask or convert the result yourself.
- Nothing checks the symbol's real signature against the call. A wrong shape is undefined
  behaviour, not a located error: the compiler never saw the library. That is why the
  namespace is the `ffi` capability (the same one `extern "C"` needs), and why a program that
  uses it should be the smallest one that can do the job.
- Every use of an `ffi::` native must be inside `unsafe { }` (E0310), the same rule the
  `extern "C"` declarations have and for the same reason.
- Strings, structs, callbacks and `Vec` do not cross here. They all need a signature the
  compiler knows, and this path has none. Use `extern "C"` with `--link` for those.
- Backends: the native llvm targets (Linux, macOS through `dlopen`; Windows through
  `LoadLibraryA`, compile-verified only) and Android (bionic's `dlopen`; build-verified only,
  not run on a device here). `ruu run`, `--backend=js` and `--backend=wasm` answer
  `Err(ffi::unsupported_backend)` or refuse at build time, because they cannot load a library.

## Building a C library for Android

zig ships no bionic headers, so a C file that says `#include <stdlib.h>` for an
`aarch64-linux-android` target fails on its first line - with or without `-ffreestanding`, which
changes the language rules and not the header search path. The language therefore carries the
declarations itself, once, at `compiler/backend/vendor/bionic/include`: 18 names, 509 lines, the
union of what the vendored SQLite, miniz and BearSSL archives used to each declare separately.

    zig cc -target aarch64-linux-android -ffreestanding -fno-sanitize=undefined \
      -isystem <ruu>/compiler/backend/vendor/bionic/include -c mylib.c -o mylib.o
    zig ar rcs libmylib.a mylib.o
    ruu build prog.ruu --backend=llvm --target=aarch64-linux-android --link=libmylib.a

Every symbol stays undefined in the archive and the device's `libc.so` resolves it at load, so an
APK carries no libc of its own. `-fno-sanitize=undefined` is not optional: `zig cc` compiles C with
UBSan in Debug mode and there is no UBSan runtime for the Android target, so a library built
without the flag carries `__ubsan_handle_*` references the device's linker cannot resolve.

What that buys, and where it stops: a library whose needs fit those 18 names builds for Android
with no SDK - SQLite, miniz, stb, BearSSL and PCRE2 all do, which is most portable C. A library
that includes a header outside the set, or needs a declaration only a real sysroot carries, still
needs one: `--sysroot=<ndk>/toolchains/llvm/prebuilt/<host>/sysroot`. The honest sentence is that
Ruu can bind a C library built against bionic declarations or an NDK sysroot, and cannot yet take
an arbitrary C library's build as it stands.

## A real library, a real build system

The section above is the command. This one is what happens when the library brings its own CMake:
libexpat 2.6.2, no shim, built for `aarch64-linux-android` by expat's own build system against the
shared declarations and nothing else. `tools/android-cmake/` holds the three files that do it
(`zig-android-cc`, `android-toolchain.cmake`, `build-expat-android.sh`), and
`tests/expat_build.test.js` keeps them honest: the archive it produces links into an Android Ruu
program, and the same source built for the host answers through the binding in a run.

Five things are needed, in the order they bite, and each is a reason rather than a flag:

1. `-fPIC`. The artifact Ruu links is a shared object, and an archive built without it fails at
   link with `relocation R_AARCH64_ABS64 cannot be used against local symbol; recompile with -fPIC`.
2. `CMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY`. A configure step compiles **and links** a test
   executable by default, and there is no libc to link one against for this target - that is the
   premise of the whole exercise. Without this every check fails and the configure dies early.
3. `CMAKE_C_BYTE_ORDER=LITTLE_ENDIAN`. CMake's `TestBigEndian` tries to **run** a cross-compiled
   binary. Naming the byte order takes the modern path and skips the run; without it the configure
   stops at `no suitable type found`.
4. Host `ar` and `ranlib`. Pointing `CMAKE_AR` at zig makes CMake invoke `zig qc`, which is not a
   zig command; `zig ar` exists but CMake's archive rule cannot spell it.
5. Two definitions and one edited line: `-DXML_DEV_URANDOM`, because expat refuses to build without
   an entropy source and `/dev/urandom` is the right one on Android, and after the configure,
   delete `#define off_t long` from the generated `expat_config.h`.

The fifth is a class, not an incident, and it is worth its own paragraph. That `#define` is there
because the check that would have found `off_t` could not link a test binary for a freestanding
target, so expat's configure **guessed** - and the guess collides with the `off_t` the shared
declarations already carry (`cannot combine with previous 'long long' declaration specifier`). Any
configure-generated config header that redefines a libc type does this, and the shared set is what
makes it visible in one line instead of three copies of the same mistake.

Autotools needs one more thing, and the reason is in zig's own words. `AC_PROG_CC` compiles **and
links** a test program before anything else can be told otherwise, and zig cannot provide a libc for
an Android target at all:

    $ zig cc -target aarch64-linux-android hello.c -o hello
    error: unable to provide libc for target "aarch64-linux.5.10...7.2-android.29"
    info: zig can provide libc for related target aarch64-linux.3.7.0-gnu.2.17
    info: zig can provide libc for related target aarch64-linux.3.7.0-musl

So expat's own `./configure --host=aarch64-linux-android` stops at `C compiler cannot create
executables`, and the real reason is the line above, buried in `config.log`. The way through is to
make the link test produce a **shared object**, which links fine with undefined symbols and is never
run: `tools/android-cmake/zig-android-autotools-cc` adds `-nostdlib -shared`, and
`build-expat-autotools.sh` drives configure with it and then runs `make -C lib` rather than `make`
(expat's examples and tools use stdio functions the shared set does not carry, and they are not part
of the library). That produces the same arm64 archive as the CMake route, from the same source, and
it links into the same Android program.

What that leaves, stated plainly: Ruu can build a C library for Android with either build system
when the build system can be told not to run its test programs - CMake needs one variable, one byte
order and two host tools; autotools needs a compiler wrapper that links a shared object instead of
an executable - and when its configure-generated config header does not redefine a libc type the
shared declarations already carry. An NDK sysroot is no longer required for either.

## Termux and Android
Build the library for the Android target with the same toolchain
(`zig cc -target aarch64-linux-android -fno-sanitize=undefined -c ...`), then
`ruu build --target=aarch64-linux-android --link=...`. The `-fno-sanitize=undefined` is not
optional here: `zig cc` compiles C in Debug mode with UBSan, and no UBSan runtime exists for
`aarch64-linux-android`, so a library built without the flag carries `__ubsan_handle_*`
references that the device's linker cannot resolve. The build names the library and the flag
when that happens, instead of printing linker output. On Termux itself, build the C library with Termux's own compiler for the device
ABI (aarch64) and link that archive; do not mix a desktop Linux archive in. The result is a
shared object and is loaded by the app (System.loadLibrary), it is not run on the build machine.
Libraries that need libc symbols the device's libc.so lacks fail at load time, not at build time.

**A C file that includes a libc header cannot be built for the Android target as it stands**, and
this is the first thing a person trying a C library hits. Measured on zig 0.17.1, with a one-line
file whose only content is `#include <stdlib.h>`:

    zig cc -target aarch64-linux-android -fno-sanitize=undefined -c t.c
      t.c:1:10: fatal error: 'stdlib.h' file not found
    zig cc -target aarch64-linux-android -ffreestanding -fno-sanitize=undefined -c t.c
      t.c:1:10: fatal error: 'stdlib.h' file not found

So it is the toolchain and not a flag: `-ffreestanding` changes the language rules, not the header
search path, and the toolchain ships no bionic include directory at all (there is no `android` entry
under its `lib/libc/include/`). Substituting a Linux header set does not work either - pointing
`-isystem` at the toolchain's glibc headers fails inside `bits/types.h`, because those headers
describe a different libc.

There are two ways to build a real C library for Android, and they cost different things:

1. **An NDK sysroot.** `--sysroot=<ndk>/toolchains/llvm/prebuilt/<host>/sysroot` supplies the bionic
   headers. Nothing is added to the APK by doing this: bionic is on every device and the shared object
   leaves its symbols undefined for the loader to resolve, which is what the vendored miniz archive
   already does - the APK built from it imports 148 symbols, all of them bionic (`malloc`, `free`,
   `fstat`, `pread`, ...), and carries no libc of its own. The cost is an NDK on the build machine,
   which is the dependency this project has otherwise avoided. Not measured here: no NDK on this box.
2. **Hand-written bionic declarations**, which is what the vendored libraries do today: the SQLite
   archive builds against 13 headers totalling 509 lines, miniz against 4 headers totalling 72. The
   union of the two is 14 header names - `assert, ctype, dlfcn, errno, fcntl, math, stdio, stdlib,
   string, sys/*, time, unistd, utime` - which is the whole surface a portable C library normally
   needs. Today that set is written once per library; it could be written once.

The honest sentence for a user: Ruu can bind a C library that has been built against bionic
declarations or an NDK sysroot. It cannot yet take an arbitrary C library's build as it stands.
