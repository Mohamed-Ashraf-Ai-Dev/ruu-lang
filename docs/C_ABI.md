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
  - Neither spelling carries a length, so a return that can contain a NUL byte inside its
    bytes is still truncated at the first NUL: use a struct or an out-parameter shape for
    binary results.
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
