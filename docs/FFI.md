# FFI: calling C, and being called by C

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

Ruu reaches foreign code through three boundaries, and they are not interchangeable:

| Boundary | Declared with | Backends | What crosses |
|---|---|---|---|
| A C library linked at build time | `extern "C" fn ...;` plus `--link=<archive>` | `llvm` only | scalars, `string`, scalar-only structs, callbacks |
| A JavaScript host | `extern "js" fn ...;` | `js`, `wasm` (and the page) | scalars, `string`, `bytes`, scalar callbacks |
| A library chosen while the program runs | `ffi::open` / `ffi::sym` / `ffi::call_i64` | native `llvm` targets | `int64` or `float64`, up to six arguments |

`extern "C"` is llvm only, and the other three refuse it by name. Measured on 7f040489:
`ruu build --backend=js` gives `E-BACKEND` at `1:1` - "extern \"C\" function 'mylib_add' needs the
native llvm backend (--backend=llvm --link=<library>); JavaScript cannot call C libraries" - and
`--backend=wasm` refuses the same declaration at `1:1`. The interpreter does not build, so it traps
when the call is reached: `5:30: runtime error [extern] extern "C" functions need the native llvm
backend`. No backend silently ignores the declaration.

Everything below was run on this page's machine: Linux x86_64, zig 0.17.1, `ruu 1.0.0`.

## A C library, end to end

The C side, `mylib.c`: a scalar function, a float function, a struct by value, a callback, and a
string the C library allocates.

```c
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

int32_t mylib_add(int32_t a, int32_t b) { return a + b; }

double mylib_scale(double x, double k) { return x * k; }

typedef struct { int32_t x; int32_t y; } Point;

int32_t mylib_dot(Point p, Point q) { return p.x * q.x + p.y * q.y; }

int32_t mylib_apply(int32_t (*f)(int32_t), int32_t v) { return f(v); }

const char* mylib_greet(const char* name, int64_t len) {
  const char* prefix = "hello, ";
  size_t n = strlen(prefix) + (size_t)len;
  char* out = malloc(n + 1);
  memcpy(out, prefix, strlen(prefix));
  memcpy(out + strlen(prefix), name, (size_t)len);
  out[n] = 0;
  return out;   /* Ruu adopts this buffer and frees it with free() */
}
```

Build it with the same toolchain that will link the program, so both sides share one C library and
one allocator:

```sh
zig cc -c mylib.c -o mylib.o
zig ar rcs libmylib.a mylib.o
```

The Ruu side declares the same functions. A `string` parameter is declared as a `string` and passed
to C as a pointer and a byte length, so a C function that takes a string declares two parameters
(`const char*`, `int64_t`) exactly as `mylib_greet` does.

```ruu check
struct Point { x: int32, y: int32 }

extern "C" fn mylib_add(a: int32, b: int32) -> int32;
extern "C" fn mylib_scale(x: float64, k: float64) -> float64;
extern "C" fn mylib_dot(p: Point, q: Point) -> int32;
extern "C" fn mylib_apply(f: fn(int32) -> int32, v: int32) -> int32;
extern "C" fn mylib_greet(name: string, len: int64) -> owned string;

fn twice(v: int32) -> int32 { return v * 2; }

fn main() {
  unsafe {
    print(to_string(mylib_add(40, 2)));
    print(to_string(mylib_scale(1.5, 4.0)));
    let p = Point { x: 2, y: 3 };
    let q = Point { x: 5, y: 7 };
    print(to_string(mylib_dot(p, q)));
    print(to_string(mylib_apply(twice, 21)));
    print(mylib_greet("ruu", 3));
  }
}
```

That program compiles (it is a `ruu check` block because running it needs the library), and built
natively it prints:

```console illustrative
$ ruu build app.ruu --backend=llvm --link=libmylib.a --out=build
wrote build/program
program is a native executable for this machine; program.ll is the LLVM IR it was built from
linked C libraries (statically, in this order): libmylib.a
run it with: build/program
$ ./build/program
42
6.0
6
42
hello, ruu
```

`42` is the scalar call, `6.0` the float, `6` the struct-by-value dot product, `42` the callback
(`twice(21)` ran in Ruu, called from C), and `hello, ruu` the string the C library allocated and Ruu
adopted and freed.

## The rules at the boundary

- **Types.** A parameter or result is `bool`, `int8`..`int64`, `uint8`..`uint64`, `float32`,
  `float64`, `string`, unit (return only), a callback, or a struct whose every field is one of the
  scalars. `Vec`, `Result`, `secret`, raw pointers, generics and nested aggregates are refused with
  `E0901`.
- **`string` in.** Crosses as `(const char* ptr, int64_t len)` (`int32_t` on 32-bit targets). A
  string reaching C holds no NUL, so C may also read the pointer as a terminated string. That is
  enforced rather than assumed, and enforced at whichever place can enforce it (docs/SPEC.md S2.7):
  `llvm` refuses every door that would put a NUL in a string - a literal containing `\0` at build
  time with `E-BACKEND`, `binary::to_utf8` and `fs::read_text` at run time with a located `[std]`
  error - and the interpreter and `js`, which do hold a NUL in a string, cannot reach this boundary
  at all: the interpreter traps at the call (`extern "C" functions need the native llvm backend`)
  and `js` refuses the build (`E-BACKEND`). Measured on all three: the interpreter reports
  `byte_len=3` for `"a\0b"` and then traps at the call, `js` never builds, and `llvm` never builds
  the string. So no backend silently hands C a short buffer. A channel is the one door that carries a
  value rather than building one, and it does not need its own check: on `llvm` a string cannot hold a
  NUL because every door above refuses one, so what a channel delivers there is NUL-free by
  construction; on the interpreter a NUL string does survive a channel, which is the property that
  test exists to prove, and it still cannot reach C, because the interpreter cannot make the call.
  C must not keep the pointer after the call returns.
- **`string` out.** C returns a NUL-terminated `char*` it allocated; Ruu adopts the buffer and frees
  it with `free()`. Return an allocated empty string for an empty result: a NULL return is a located
  `[extern]` trap. The terminator is searched for with a cap (`RUU_C_STRLEN_CAP`, 64 MB by default),
  so a buffer with no terminator is a trap, not an unbounded read.
- **Callbacks.** A top-level `fn` with 0 to 3 scalar parameters, returning unit or a scalar (no
  `string` result), crosses as a plain C function pointer through a generated thunk. Closures and
  method values cannot cross. A callback `string` arrives as a pointer and a length and is copied
  into an owned Ruu string before the callback runs, so the callback may keep it.
- **Structs.** A struct crosses by value in C layout when every field is a scalar; C declares the
  same fields in the same order, with `bool` as `unsigned char`. Over 16 bytes LLVM passes it by
  `byval`/`sret`, which it lowers correctly on every target.
- **`bool`.** One byte. A C function that returns anything but 0 or 1 traps (`[extern]`), naming the
  call site.
- **Out parameters.** `&mut T` over a scalar is a C pointer of T's own width, and the value the C
  side wrote is copied back into the place the caller passed. Every scalar width crosses, so the
  `int*`, `unsigned*`, `double*`, `float*` and `bool*` out parameters a C library actually has all
  have a declaration:

  ```ruu check
  extern "C" fn compress(dest: bytes(destLen), destLen: &mut uint64, src: bytes, srcLen: uint64) -> int32;
  extern "C" fn lz4_decompress(src: bytes, dst: bytes(n), n: &mut int32) -> int32;
  extern "C" fn split(q: &mut int32, r: &mut int32);
  ```

  A struct whose every field is one of those scalars crosses the same way, as one pointer to the C
  record, and is copied back field by field:

  ```ruu check
  struct Timespec { sec: int64, nsec: int64 }
  extern "C" fn clock_gettime(clk: int32, out: &mut Timespec) -> int32;
  ```

  What comes back is widened to the value the program holds: an `int32` is an int64 inside the
  program, a `float32` a float64, and a `bool` (or a struct bool field) traps unless C wrote 0 or 1.
  The extension follows the declared type, which is the part that is easy to get wrong by hand: the
  same four bytes read as `-1` through `&mut int32` and as `4294967295` through `&mut uint32`.

  The argument has to be a `var`: an out parameter is a pointer C writes through, so a shared `&T`
  over a `let` is refused (`E0901`) rather than letting foreign code change a binding the program
  declared immutable.

  The place it names is a local **or a struct field** (`f(out, p.x)`, `f(out, p.inner)`), because a
  struct is a block that is allocated once and never moved, so the address of a field's slot is the
  same before and after the call. A Vec element is refused, and by name rather than by accident: the
  call itself can grow or shrink the buffer, so an address taken before the call may name freed
  memory, and the index would need its bounds checked against a length the call has changed. The
  shape that case needs is "the index before, the bounds check and the address after" - not "resolve
  the place later" - and it is not built. A record and one of its own fields in the same call is
  refused too: the borrow checker answers `E0702` first, and the emitter refuses the shape for the
  cases its place rules do not model.

  The count parameter of `bytes(len)` and of `owned bytes(len)` takes the same widths, read or
  written, so a signature that counts in an `int*` is declared as written.
- **`unsafe`.** Every call to an `extern "C"` function must be inside `unsafe { }` (`E0310`).
- **Integers.** Cut to their C width at the call and extended back on return. Use fixed-width types
  in a binding: C `long`, `size_t` and `char` have no portable Ruu spelling on purpose.

## What refuses the program, and where

```console illustrative
$ ruu run app.ruu
app.ruu:13:30: runtime error [extern] extern "C" functions need the native llvm backend; build with --backend=llvm --link=<library>
$ ruu build app.ruu --backend=js --out=jsbuild
app.ruu:3:1: error[E-BACKEND]: js cannot compile Fn at 3:1: extern "C" function 'mylib_add' needs the native llvm backend (--backend=llvm --link=<library>); JavaScript cannot call C libraries
$ ruu build missing.ruu --backend=llvm --link=libmylib.a --out=miss
missing.ruu:1:1: error[E-BACKEND]: llvm cannot compile Fn at 1:1: the C symbol 'no_such_symbol' is not defined in libmylib.a
```

The interpreter checks the program and traps when the call is reached, because it has no way to load
a library. `js` and `wasm` refuse at build time. A symbol no library defines is refused by name
before the linker is asked to explain it.

## The allocator a host has to respect

The `wasm` module and the `extern "js"` boundary share one memory convention, and a host that
returns a string or bytes value has to follow it:

- a `string` is a pointer to NUL-terminated UTF-8;
- `bytes` is a pointer to a block laid out as a 64-bit little-endian length followed by the data;
- a value the host hands to the program MUST be allocated with the module's exported
  `ruu_alloc(n)`.

`ruu_alloc` is the runtime's own allocator, and its shape is the part that is easy to get wrong: a
returned pointer has a **16-byte header immediately before it**, is 16-byte aligned, and its storage
is zeroed. The header holds the block's size class, which is why the runtime can free a block
without being told its size, and why a pointer the runtime did not make is handed to libc's `free`
instead. So: never write before the pointer, never free a runtime block with libc's `free` on a
target where the runtime owns it, and do not keep the pointer after the value is consumed.

On native targets the runtime allocates through libc, so a buffer a C library allocated is freed
with `free()` normally, and a C library built with the same toolchain shares one allocator with the
program.

## Three traps, and what actually happens

The boundary is `unsafe` for a reason: the compiler checks the shape of the declaration and nothing
about what the C side does with it. These four are the ones a person hits, each run on this tree,
with the command that shows it. They are open defects in this version, not documented features, so
the page says what happens today rather than what should.

Each one carries the tracking id of the defect, and `tests/ffi_traps_documented.test.js` reproduces
all four: it builds the C library, runs the programs and asserts what this page says. That test is a
drift gate, not a specification - when a defect is fixed it goes red, and the paragraph it covers is
deleted rather than kept as history.

### 1. A string result says who owns it (this one is fixed)

A `string` result used to mean "Ruu adopts and frees the pointer", so a C function returning a static
buffer - `sqlite3_errmsg`, `strerror`, `getenv`, `zlibVersion`, every getter in every C library - was
freed by us and the program died in the allocator with `free(): invalid pointer` and exit 134, from a
declaration that typechecked. The declaration now says which side owns it, and there is no default:

```ruu check
extern "C" fn sqlite3_libversion() -> borrowed string;
extern "C" fn make_name() -> owned string;
```

- `-> owned string` - the C side allocated it with the C library's own allocator; Ruu adopts the
  pointer and frees it at scope end. This is what a function returning `strdup`/`malloc` memory means.
- `-> borrowed string` - the C side keeps the pointer (a static buffer, a literal, a pointer into its
  own memory); Ruu **copies the bytes** into a string it owns and never frees the pointer. The copy is
  one `strlen` and one allocation per call, and it is the price of not putting a lifetime into the type
  system for one interop case.
- neither word - **refused at build** with E0901, naming both, because guessing is what corrupted the
  heap.

A NULL from either is a located trap at the call (`a C function returned a null string pointer`), so a
SQL NULL column or an unset variable is a diagnostic rather than a `strlen` on address zero. A NULL is
not turned into an empty string: "no value" and "empty value" must not become the same value.

**Status:** fixed. `tests/ffi_borrowed_return.test.js` proves all of it, including the control that
distinguishes a copy from an alias: the C side overwrites its static buffer after the borrowed call
returns, and the Ruu string must still read the original bytes.

### 2. A buffer with NUL bytes comes back truncated

A `string` result is read as a NUL-terminated C string, so a buffer with an embedded NUL is cut at
the first one, silently. This C function writes four bytes, `a`, NUL, `b`, NUL:

```c
const char* with_nul(void) {
  char* p = malloc(4);
  p[0] = 'a'; p[1] = 0; p[2] = 'b'; p[3] = 0;
  return p;
}
```

```ruu check
extern "C" fn with_nul() -> owned string;

fn main() {
  unsafe {
    let s = with_nul();
    print(to_string(string::byte_len(s)));
    print(s);
  }
}
```

It prints `1` and `a`, and exits 0: four bytes in, one byte out, nothing said.

**What to do:** return `owned bytes(len)` instead, with the length written through a named `&mut
int64` parameter. The same three bytes through that shape:

```c
char* with_nul_len(long* n) {
  char* p = malloc(3);
  p[0] = 'a'; p[1] = 0; p[2] = 'b';
  *n = 3;
  return p;
}
```

```ruu check
extern "C" fn with_nul_len(len: &mut int64) -> owned bytes(len);

fn main() {
  unsafe {
    var n: int64 = 0;
    let b = with_nul_len(n);
    print(to_string(binary::len(b)));
  }
}
```

It prints `3`: the whole buffer, the NUL included. The two shapes are not interchangeable and the
difference is silent, so this is a rule about the C side's declaration rather than a habit: measured
on this tree, the same three bytes come back as `byte_len=1` through `owned string` and
`binary::len=3` through `owned bytes(len)`. A binding that returns compressed data, a hash, an image
or any other binary payload must use the second. A `string` result stays right for text, where a NUL
is not data but a mistake.

**Status:** the silent cut in a `string` result is by contract and stays - a NUL-terminated read is
what the C side declared. The hole was that there was no other shape, and that is fixed: an extern
result may be `owned bytes(len)`, a C buffer whose length the library wrote through the named
parameter, and `tests/ffi_traps_documented.test.js` proves the two shapes side by side on one C
library - one byte out of the `string`, all three out of the `bytes`.

### 3. `binary::to_utf8` and a NUL: closed, all four backends return the same error

This used to be the section where the backends disagreed: the interpreter returned `Ok` holding a
string with a NUL in it, and `llvm` trapped. It is closed. A NUL is a valid codepoint that a `string`
cannot carry, so `to_utf8` - which is already fallible - reports it as a named error, and every
backend reports the same one:

```ruu
fn main() {
  let b = binary::concat(binary::from_utf8("a"), binary::zero(1));
  match binary::to_utf8(b) {
    Ok(s) => { print("ok, " + to_string(string::byte_len(s)) + " byte(s)"); }
    Err(e) => { print("err " + e.code); }
  }
}
```

```text
err binary::nul_in_string
```

On the interpreter, on `js`, on `llvm` and on `wasm`, identically. `binary::nul_in_string` is the
code; the message says a string cannot carry a NUL byte and that `bytes` is the type that can. A
program can branch on it, which is the point: bytes read from a file that happen to contain a NUL are
a condition a program can recover from, not a reason to kill it.

Validity is decided before the NUL question, on every backend. Bytes that are not UTF-8 are not text
at all, so a buffer that is both NUL-bearing and undecodable answers `binary::bad_utf8` - there is no
string to say anything about a NUL in. Only a buffer that decodes cleanly can answer
`binary::nul_in_string`:

```text
ff after a NUL            ->  err binary::bad_utf8
"a" followed by a NUL     ->  err binary::nul_in_string
```

**What to do:** treat a NUL-containing byte sequence as `bytes`, not as text, and handle the error if
you call `to_utf8` on something that may contain one. Nothing has to differ per backend any more.

**Status:** closed. `tests/to_utf8_nul.test.js` runs one fixture on all four backends and asserts the
same output from each.

### 4. The Android toolchain ships no bionic headers

`zig cc -target aarch64-linux-android` has no Android system headers, so a C file that includes one
does not compile for the target, with or without `-ffreestanding`:

```sh
$ zig cc -target aarch64-linux-android -ffreestanding -c hdr.c -o hdr.o
```

```text
hdr.c:1:10: fatal error: 'stdio.h' file not found
```

That is the toolchain, not a flag. `-ffreestanding` changes the language rules and not the header
search path, and there is no `android` entry under the toolchain's `lib/libc/include/`. Pointing
`-isystem` at the toolchain's glibc headers does not work either: those headers fail inside
`bits/types.h`, because they describe a different libc. `docs/C_ABI.md` carries the full measurement.

The headers have to come from a directory, and this repo carries one set for every library that needs
them: `compiler/backend/vendor/bionic/include`, 20 headers and 544 lines, covering `assert`, `ctype`,
`dlfcn`, `errno`, `fcntl`, `inttypes`, `math`, `stdio`, `stdlib`, `string`, `sys/file`, `sys/ioctl`,
`sys/mman`, `sys/param`, `sys/stat`, `sys/time`, `sys/types`, `time`, `unistd` and `utime`. The same
file compiles against it with `-isystem compiler/backend/vendor/bionic/include` and
`-fno-sanitize=undefined`; `tests/ffi_traps_documented.test.js` compiles a file that includes
`stdio.h`, `stdlib.h` and `string.h` that way and asserts the object is written.

Those are declarations, not a libc. Every symbol stays undefined in the object and the device's
`libc.so` resolves it at load, so nothing is added to the APK. A header the set does not carry, or a
structure layout bionic does not share (`struct stat` is the usual one), belongs in that set rather
than in a private copy beside one library, and `compiler/backend/vendor/bionic/README.md` says the
same. The runtime's own Android build compiles against it too.

**What to do:** build the library with that `-isystem` line and link it as the cross-compiling
section shows. Nothing here is a defect in Ruu: the toolchain limit holds at zig 0.17.1, and the gap
it left for a library author was tracked as `todo-01M9QNW7N7DQJ8EX3NW513DK15`, which is closed
because the shared set is what closes it.

## A library chosen at run time

`ffi::open` loads a library while the program runs, and `ffi::sym` finds a symbol in it:

```ruu check
fn main() {
  unsafe {
    let h = ffi::open("/tmp/ffi/libmylib.so");
    let p = ffi::sym(core::unwrap_or(&h, 0), "mylib_add");
    let args: Vec<int64> = Vec::from([40, 2]);
    let r = ffi::call_i64(core::unwrap_or(&p, 0), &args);
    print(to_string(core::unwrap_or(&r, 0)));
    ffi::close(core::unwrap_or(&h, 0));
  }
}
```

Two shapes exist, both up to six arguments (the register-argument count on x86-64 and AArch64):
`int64` in and out, or `float64` in and out. Nothing checks the symbol's real signature against the
call: a wrong shape is undefined behaviour, not a located error. That is why the call has to sit in
an `unsafe` block (`E0310`), and why a build that runs under a capability policy has to grant `ffi`:
`--allow=fs.read` on its own refuses the program with `error[E-C001]: ... uses extern and needs the
'ffi' capability, which it was not granted`, and a build with no policy at all allows everything.
Use `extern "C"` with `--link` whenever the signature is known, which is nearly always.

## Cross-compiling

Build the C library for the target with the same toolchain, then link it into the program. For
Android:

```sh
zig cc -target aarch64-linux-android -ffreestanding -fno-sanitize=undefined \
        -isystem compiler/backend/vendor/bionic/include -c mylib.c -o mylib.o
zig ar rcs libmylib.a mylib.o
ruu build app.ruu --backend=llvm --target=aarch64-linux-android --link=libmylib.a --out=out
```

The `-isystem` directory is what makes a library that includes a libc header compile at all, since
the toolchain ships none for that target (section 4). `-fno-sanitize=undefined` is not optional
either: `zig cc` compiles C in Debug mode with UBSan, and no UBSan runtime exists for
`aarch64-linux-android`, so a library built without it carries `__ubsan_handle_*` references the
device's linker cannot resolve. The build names the library and the flag when that happens instead of
printing linker output. Android and Windows artifacts are compile- and link-verified only: they were
never run here.

`docs/C_ABI.md` is the short normative version of this page, `docs/EXTERN_CALLBACKS.md` covers the
JavaScript callback ABI in detail, and `docs/SPEC.md` §10 states the rules a conforming
implementation must keep.
