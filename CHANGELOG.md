# Changelog

All notable changes to Ruu are recorded here. Releases carry a version number (`0.7.0` is the first public one); each build also has a build id, printed by `ruu --version`.

## Unreleased

- **A type can say what its own order is, and the library sorts by it.** `impl Ord for V { fn cmp(&self, o: V) -> int64 }`
  makes `collections::sort_with(&v)` sort by the type's own order - negative when `self` comes
  first, zero when equal in that order, positive when it comes after - instead of the caller passing
  a comparator. The sort is stable: equal keys keep their input order. `collections::sort_by`, which
  takes a comparator, is unchanged, so nothing written against it stops compiling.
- **A type can be walked by `for`.** A struct or enum with a method `fn iter(&self) -> iter::Iter<T>`
  can be used as `for x in v`, and the collection is still usable after the loop, which is what a
  `Vec`, a string, bytes and a range already do. The loop becomes `for x in v.iter()`, so no new
  syntax, no new trait and no backend work: the existing `iter::Iter` loop does the walking, and the
  type decides the order it yields. A type with no `iter` method is refused with the same
  "cannot iterate over ..." (E0214) it gave before.
- **A type can define `==` and `!=`.** `impl Eq for V { fn eq(self, o: V) -> bool { ... } }` makes
  `a == b` mean `a.eq(b)` and `a != b` mean `!(a.eq(b))`, so a type whose equality is its own rule -
  a complex number kept normalised, a money type that rounds to the cent, a string compared without
  case - can say so, and `!=` stays the negation of the same call rather than a second method. A
  struct with no impl is compared structurally, field by field, as before, so nothing that compiled
  changes meaning. The method must answer for every pair of values, because a `==` that can trap is
  unusable in a match arm; a type that implements `Eq` is asserting its equality is an equivalence
  relation, which a collection keyed by equality may assume. `impl Eq` on a primitive is refused with
  its own code (E0247): equality on an `int64` is its value.
- **A type can define `+`, `-`, `*`, `/` and `%`.** `impl Add for V { fn add(self, o: V) -> V }` makes `a + b` mean
  `a.add(b)`, and `impl Sub for V` does the same for `a - b`. Before this, `impl Add for V` was refused with "unknown trait 'Add'" (E0101) and the
  operator with "operator '+' cannot be applied to V and V" (E0201), so a complex number, a matrix, a
  money type or a fixed-point type could only be written as `add(a, b)`. Measured on the interpreter,
  `js`, `llvm` and `wasm`: (3+4i) + (1-2i) prints 4 and 2 - the answer a reader checks in his head.
  No backend changed: the operator is rewritten into the method call in the checker, the way named
  arguments are, so the four backends run it without knowing operators can be overloaded. Built-in
  arithmetic, string concatenation and comparison are unchanged, which is the differential that
  proves no built-in operator moved. `/` returns `Self` like the others and what its own zero means
  is the type's contract; a type that cannot answer a zero divisor must trap with a position, never
  return a sentinel - measured: (3+4i) / (1-2i) is -1+2i on all four backends, and dividing by 0+0i
  traps as `[divzero] division by zero` at the position inside the impl.

- **A worker can carry owned data.** `concurrent::spawn_vec_int64(worker, v)` starts a top-level
  `fn(Vec<int64>) -> int64` with a COPY of the Vec: the worker pushes to its own block and the
  caller's Vec is unchanged, so the two cannot race over one buffer. Before this a worker could only
  be handed a scalar - the call was refused with "worker must be a top-level fn(int64) -> int64" and
  "expected int64, found Vec<int64>". Measured on the interpreter, `js` and `llvm`: a two-element Vec
  gives 3 (the worker's copy after its push) and 2 (the caller's Vec, unchanged); with the clone
  removed from the `llvm` path the same program gives 3 and 3, which is why the second number is the
  assertion. `wasm` refuses the call by name, because it has no native threads. A handle cannot
  travel: a `Vec<MutexInt64>` payload is refused with a sentence naming the handle and pointing at
  `clone_mutex`, a channel endpoint, or owned data instead.

- **A `move` closure can capture a concurrency handle.** `let f = move || concurrent::mutex_update(&m,
  bump);` now compiles and shares the one lock: a `move` closure owns a copy of each capture, so the
  handle it holds is the same lock, queue or cell, and calling it twice is two uses of one handle.
  Measured on the interpreter, `js` and `llvm` (a mutex captured by a move closure, called twice,
  then locked from outside: 1, 2, 3), and `wasm` refuses the program by name because it has no
  threads. The refusal is narrowed rather than lifted: a closure that is not `move` still cannot
  capture a handle, and no closure may capture a join handle, because a copy of a join handle is a
  second join of the same worker. Both refusals are `E0800` and name the capture. No program in the
  tree changed verdict (1,064 checked: 643 compile, 421 refused, identical before and after).
- **A `bytes` value can be walked.** `for b in data { }` yields each byte as a `uint8`, in order, on
  the interpreter, `js`, `llvm` and `wasm`. Until now the shortest path to real data - `fs::read_bytes`
  returns a `bytes` value - had no loop: the only route was an index and a `binary::get` per byte,
  which returns a `Result` that has to be matched on every single byte, so the first file-reading
  program in the language was a `while`, an index and a match. Measured on all four backends, the four
  bytes of the tag "cmap" walk to 99, 109, 97, 112, a count of 4 and a sum of 417. On `llvm` the loop
  is an index and a byte load - the block's first eight bytes are the length and the data follows -
  so there is no call per element; `binary::get` allocates a `Result` block per byte, which is the
  cost this loop removes. A string is still not iterable (`E0214`): this walks bytes, not text. It
  does NOT remove the copy `binary::from_utf8` makes of a string, which is the borrowed-view
  question (slices), not this.

- **Reading a string byte by byte now has a documented route, and the refusal points at it.** A string
  is read as bytes rather than indexed: `binary::from_utf8(s)` gives its UTF-8 bytes,
  `binary::get(b, i)` reads one as a `Result<uint8>` with a `uint64` index, and `string::byte_len(s)`
  is the byte count. The four bytes of an OpenType tag out of a string print 99, 109, 97, 112 on the
  interpreter, `js` and `llvm`. The refusal for `s.byte_at(0)` used to answer with
  `string::byte_len(s, ...)` - a length function with one parameter, so following the advice produced
  an arity error - and now names `binary::from_utf8` and `binary::get`. Measured, the conversion is
  not free: one `binary::from_utf8` of a 124,000,000-byte string raises peak RSS from 122,892 KB to
  244,204 KB, so the bytes are a copy of the string's buffer.
- **A `Vec` fits a window parameter.** `fn sum(xs: [int64]) -> int64` now takes a `Vec<int64>`
  directly, so a function can read a caller's Vec without the caller building a second Vec of the
  right shape - the thing a window exists for. Passing one is borrowing, not moving: the Vec is
  still usable after the call, and the callee reads the Vec's own buffer and length, so nothing is
  copied and no block is allocated. Measured on the interpreter, `js`, `llvm` and `wasm`: a Vec
  holding 4, 5, 6 gives len 3, sum 15, and 16 through a second function that calls the first, then
  22 after a push - the same numbers on all four. A `Vec` of another element type is still refused
  (E0200), and a window still cannot be stored in a field or returned.

- **An array parameter without a length carries its length on the native backends.** `fn sum(xs:
  [int64]) -> int64` accepts an `[int64; N]` for any N, and `len(xs)` and `xs[i]` now read the length
  the caller passed instead of reading it out of the type, where it was null. Before this the program
  compiled, printed 6 and 15 on the interpreter and `js`, and aborted on `llvm` and `wasm` with
  `runtime error [bounds] index 0 out of bounds for length 0` - a program the checker accepted that
  died on the two backends a shipped app uses. A window parameter now takes one hidden length
  argument; a window passed on to a second function keeps it, a method's window parameter works, and
  a window is borrowed rather than cloned. Measured on all four backends: `[1,2,3]` sums to 6,
  `[4,5,6]` to 15, `len` is 3, a window handed to a second function adds its 1, and a method's window
  parameter sums a struct's array to 24. At this commit a window still cannot be made from a `Vec`;
  the next commit in this landing makes one fit, so no reader is handed a trap and no reader is
  handed the older sentence either.

- **A window can be written through.** `fn fill(w: &mut [int64])` called as `fill(&mut v)` writes
  into the caller's Vec: a mutable window is the half of a slice that real programs reach for - fill
  this buffer, scale this array in place - and it is how a function stops returning a new collection.
  Measured on the interpreter, `js`, `llvm` and `wasm`: three elements become 0, 10 and 20 through a
  second function, and the caller's Vec holds them with its length still 3. Nothing is copied: the
  callee receives the Vec's buffer and writes land there. The borrow checker refuses a `&mut` window
  beside a read of the same Vec in one call (E0702, "cannot borrow 'v' again while it is already
  borrowed mutably"), so the write cannot race a read the caller still holds.

- **A `string` fits a `[uint8]` window, over its bytes.** `fn tag(s: [uint8]) -> int64` now takes a
  `string` directly, by the same rule that lets a `Vec<T>` take `[T]`: a container fits a window of
  its elements, and a string's elements are its bytes. So the window is over BYTES, not characters:
  `len(s)` of `"héllo"` is 6, and `s[2]` is 169, the continuation byte in the middle of `é`. Measured
  on the interpreter, `js`, `llvm` and `wasm`: byte sum 417 for `"cmap"`, 795 for `"héllo"`, callee
  length 4 and 6, and bytes 195 and 169 at offsets 1 and 2 - the same six numbers on all four
  backends. On `llvm` and `wasm` this is free: a string is already a byte pointer and the window's
  length is its `strlen`, measured on llvm at 122,852 KB peak to walk a 124,000,000-byte string's
  bytes through a window against 244,204 KB for the same walk through `binary::from_utf8`. On the
  interpreter and `js` the call site CONVERTS the string to bytes once per call, not per index.
  A byte window is over a `string`'s bytes and only those: an array or a `Vec` of bytes is refused,
  because a slot is eight bytes and a string's byte is one. Every other element keeps its eight-byte
  slot, and an index reads the element at its own width out of it - an `int32` slot as an int32, a
  `bool` slot as a bool - so `[int32; 3]` holding `[1, 20, 3]` still prints `[1, 20, 3]` on all four
  backends and a `[bool; 4]` still prints `true` and `false`.

- **A `hash` module: FNV-1a 32-bit and Adler-32, in pure Ruu.** `import hash;` gives
  `hash::fnv1a32(s)` and `hash::adler32(s)`, written in the language so every backend computes the
  same number with no emitter work. Each is checked against its published vector on all four
  backends (`""` -> 2166136261 and `"foobar"` -> 3214735720 for FNV-1a, `"Wikipedia"` -> 300286872
  for Adler-32), and CRC-32 stays where it already was, in `binio::crc32`, rather than gaining a
  second implementation. Composed with `comptime`, a format id is one line:
  `comptime const ORDER_V1: int64 = hash::fnv1a32("order:v1:item,qty,price");`.

- **`comptime` constants: a value computed while the program is compiled.** `comptime const CHECK:
  int64 = sum_squares(100);` runs the function at compile time and bakes `338350` into the program
  as a literal, so a table, a checksum or a mask costs nothing at run time. The expression may call
  any function available then - loops included - and may not touch a file, the clock, the arguments
  or the network: that is refused by name and position (`E0245`) rather than deferred to run time,
  because a comptime value the author believes is free and is not is worse than none. A comptime
  value is a number, a string, a bool or `none`, since it becomes a literal, and it is an ordinary
  constant afterwards, so no backend knows the feature exists. An FNV-1a 32-bit loop written as an
  ordinary function and called once as `comptime const ID: int64 = fnv1a32("...")` is the shape it
  is for, and the test checks it against the published vectors (empty -> 2166136261, "foobar" ->
  3214735720) on all four backends.

- **A comptime constant can be a table.** When the declared type is a fixed-size array, a function
  that builds the values with a `Vec` and a loop is baked in as an array literal:
  `comptime const CRC32: [int64; 256] = crc32_table();` generates the published CRC-32 table while
  compiling, and the program only reads it. The length must match the declaration exactly - a table
  one element short is refused naming both numbers, never truncated or padded - and an element that
  is not a literal is refused by its index. A table is emitted as a constant block of the same
  eight-byte slots a runtime array allocates - nothing is built at start-up - so numbers, bools and
  floats work on all four backends. A table of strings works on the interpreter, js and llvm; wasm
  refuses it by name, because a pointer cannot go into a static initializer there.

- **A call can name the parameter it fills.** `greet(greeting = "sabah", name = "mona")` fills the
  same two parameters in any order, and a named argument works on a function, a method, and a call
  through `&dyn Trait`. The parser records the form and resolves nothing; the checker matches the
  names against the callee's signature and rewrites the call into a positional one, filling any
  defaulted parameter the call leaves out, so no backend knows the feature exists. A name that is
  not a parameter is refused with the nearest one named (`E0240`) - or, when the name is a variable
  in scope, with the parentheses that would make it an assignment - and a repeated name or a
  positional argument after a named one is `E0241`.

- **A function parameter can declare a default, so a caller can leave the last arguments out.** `fn
  greet(name: string, greeting: string = "ahlan")` is callable as `greet("mona")`, and the omitted
  parameter takes the declared value. The default is a constant literal the declaration supplies,
  the same rule a struct field default uses and for the same reason: it is copied into the call
  rather than evaluated there, so a string default is a pointer into the program's own data and
  nobody frees it. A default that calls or names something is refused by name (`E0239`), a parameter
  with no default must still be given (`E0216`, unchanged), and the call is completed in the checker
  so no backend knows defaults exist - the same program answers the same on the interpreter, js,
  llvm and wasm. A trait method and its implementation must declare the same
  default for a parameter (`E0243`): a caller holding the trait fills in the trait's default and a
  caller holding the concrete type fills in the implementation's, so two declarations would give one
  method two answers.

- **A parameter can say `borrowed`, so a signature can promise it only looks at the value.** `fn
  measure(borrowed s: string) -> int64` may read `s`, measure it, and pass it to another borrowed
  parameter, and may not keep it: returning it, placing it in a struct literal, or assigning it into
  a field or element is `E0708`, naming the parameter and the position. The caller keeps the value
  and can use it after the call. The keyword is the one an `extern "C"` result already uses to
  answer who owns a buffer. `borrowed` with `mut`, `borrowed` on a move type (a `Vec` or a struct
  that holds one), and `borrowed` on an `extern` parameter are refused by name (`E0709`) rather
  than accepted and quietly ignored. What it does not do yet: it does not track a borrowed value
  through a call into a function that keeps it, and it does not lend a move type - both are rows,
  not silent gaps. `tests/borrowed_param.test.js` covers the allowed shapes on all four backends
  and every refusal, and 11 of its 12 cases go red when the feature is removed.

## 1.1.0

Minor release. New surface plus the memory-safety chain. `docs/RELEASE-NOTES-1.1.0.md` is the reviewed
document; this section is the record for someone with existing code.

**Added, and it will not break anything you have written**

- `asset::` - the files packaged with the app: `read`, `read_range`, `exists`, `size`,
  `left_behind_count`, `left_behind_path`.
- `duration::` - a millisecond count with units that round-trip through `parse`: 22 functions from
  `from_seconds` to `to_compact`. Overflow is a run-time error, not a wrapped number.
- `font::` - the ordinary text call draws a shaped, antialiased face, measured and wrapped in pixels.
  `gfx::draw_text` is now `gfx::draw_text_bitmap` and the old name is refused by name, which is the
  one source change this release asks of anyone.
- `paths::` - polylines, quadratic and cubic curves, fill and widened strokes in integer fixed point.
- `fontmetrics::` - measuring a face without importing `gfx`.
- `os::cwd`, `os::home_dir`, `os::cpu_count`, `os::monotonic_ms`.
- An `extern "C"` string return must say `owned` or `borrowed`; a declaration that does not say is
  refused. Code that declares a C string return needs the annotation added.
- Diagnostic `E0236`: a condition fixed by the source, so the body never runs or always runs.
- Time zones generated from tzdata pinned in the repository.

**Fixed**

- A binding passed twice to a callee is copied for both arguments (the double free).
- A block expression drops its own `let`s when the tail cannot point into them; a `Vec<string>`
  field of a struct local frees its element strings.
- The element walk recurses into a nested struct: `vec_nested_owned` 4.00 / 112.00 to 0.00.
- The device stage compares the frame its poll saw, and skips honestly when the dialog offers no
  `Save` node instead of reporting a product failure.
- The startup gate reports the two clocks instead of failing a run over their difference.
- The leak gate counts and names every skipped row, and a figure names the backends it came from.

**Measured, and where**

- Device battery on an API 34 emulator in CI: 8 scripts, `checks=1444 pass=1425 fail=0 skip=5
  unproven=14`. Nothing in this release was measured on a physical phone.
- Leak figures are host x86_64 measurements with the exact counter at two sizes.

## Unreleased (build 53)

- **A struct field can declare a default, so adding a field stops breaking every literal.** A field
  written `pub fx0: int32 = 0` may be left out of a struct literal, and the omitted field then holds
  the declared value; a field with no default must still be named (E0215, unchanged). This is
  additive: every literal that names every field compiles exactly as before, and a field the literal
  does name keeps the value it names even when that value is the default. The default is a constant
  literal the declaration supplies, so it is copied into the literal rather than evaluated there:
  anything that calls or names something is E0236, and a generic struct cannot declare one (E0237).
  `tests/struct_field_defaults.test.js` runs the gates on all four backends;
  `tests/leak_struct_defaults.test.js` pins what a default costs (nothing: the same 7 blocks /
  4,226 B and the same site totals as naming the field, `DFREE fires=0`).

- **A C out parameter crosses at the width C uses, and the value comes back in the variable you
  passed.** `&mut int64` used to be the only out parameter that crossed, so a binding for a C
  function whose out parameter is `int*` (LZ4, sqlite3's `int*`, miniz's `mz_uint*`), `unsigned*`,
  `double*`, `float*` or `bool*` had no declaration at all and the workaround was a hand-managed
  `int64` temporary and a cast. Every scalar width now crosses as one pointer of its own C width, and
  what the library wrote is widened to the program's own value on the way back: an `int32` is an
  int64 inside the program, a `float32` a float64, and a `bool` traps unless C wrote 0 or 1, naming
  the call. The extension follows the declared type, so the same four bytes read as `-1` through
  `&mut int32` and `4294967295` through `&mut uint32`. The count parameter of `bytes(len)` and of
  `owned bytes(len)` takes the same widths, read or written, so `compress(Bytef*, uLongf*, ...)` and
  a function that counts in an `int*` are both declared as written. An out parameter is a pointer the
  C side writes through, so the argument has to be a `var` local: a shared `&T` over a `let` is now
  refused with `E0901` instead of letting a C function change an immutable binding.
  A struct whose every field is a scalar crosses the same way, as one pointer to the C record, and
  is copied back field by field - the shape `clock_gettime`, `localtime_r`, `stat` and `getrusage`
  have, including a record that mixes widths, where the padding has to be the C side's. A struct
  with an owned field is refused, because who frees what a pointer field points at is a different
  question and guessing it is the corruption the owned/borrowed split exists to prevent. The
  argument is a local or a struct field - `fill(out, o.inner)`, `set(out, o.tag)` - because a struct
  is a block allocated once and never moved, so a field's slot address is the same before and after
  the call; a Vec element is refused by name, since the call can reallocate the buffer and the
  address and bounds would both have to be re-established after it.
  `tests/ffi_out_params.test.js` builds a C archive with zig and asserts every width, two out
  parameters in one call, the count at `int32` for a buffer in and a buffer out, a mixed-width
  record, the bool traps on a scalar and on a field, and the refusals.
- **`os::` answers the four questions a program could not ask.** `os::cwd()` gives the directory
  a relative path resolves against (`Err(os::no_cwd)` on wasm, which has no filesystem of its
  own); `os::home_dir()` gives `?string` from `HOME`, `USERPROFILE` or `HOMEDRIVE` + `HOMEPATH`
  and needs no capability, so a program can find its own config without `--cap=env`;
  `os::cpu_count()` gives the machine's processors, at least 1 (1 on wasm, which has no
  threads); and `os::monotonic_ms()` gives a clock that never goes backwards, for measuring an
  interval where `time::now_millis` can jump. All four lower on the interpreter, the js backend,
  the native builds and wasm, and `tests/os_platform.test.js` runs the same program on all four
  and checks each answer against the process that produced it.

## Unreleased (branch `physics/raycast-rel`)

- **Behaviour fix: the velocity pass stops on a pose test, not on a fixed residual.** An island's
  adaptive top-up used to stop when its residual velocity fell under `adapt_lin`/`adapt_ang`, two
  numbers picked rather than derived, and on a loaded stack that left the bodies frozen well short of
  where they settle: the 6x7 stack of 42 boxes froze 1.16906e-2 units, 0.702 pixels, above its
  converged pose, outside a half-pixel bar. The stop test is now a pose test. `pose_tolerance` is a
  world-units field, default 8.33e-3 (half a pixel at an assumed 60 pixels per world unit, stated beside
  the default), settable with `set_pose_tolerance` and readable with `pose_tolerance`; an island stops
  when its residual velocity could not move a body further than that over the quiet window, i.e.
  `(pose_tolerance / sleep_after)` squared against the island's max squared velocity and spin. On the
  same scene the stack is fully asleep at step 31 and freezes at y 3.0003162655679514 against a converged
  3.0025099268118676, which is 2.19366e-3 units or 0.132 pixels, inside the bar by 3.8x. The control is
  the same scene with the tolerance loosened to 0.05: 1.30418e-2 units, 0.78 pixels, out of the bar and
  never fully asleep, so the assertion can fail. `cap_hits` is now a getter, defined as islands that
  reached `vel_cap` with the stop rule unsatisfied; it reads 0 on the 6x7 at the default tolerance and
  42 in 30 steps at a tolerance of 1e-6, both asserted in one run.
  Cost, same probe back to back: 52.0 ms/step against 67.0 shipped on the 6x7 (sleep off, 300 steps,
  js), and 15.06 against 15.09 on a 12 body scene with an identical pose. The rule is cheaper because
  the loose bar left islands hitting the iteration cap (200 cap hits against 0) and more contacts to
  solve.
  Recorded so it is not re-derived: a prototype of this rule reported 0.005 pixels, and that number came
  from an entry test left at a `conv_floor` of 1e-8, which ran one extra block on every island on every
  step. The rule was validated against the faithful loop, and 0.132 pixels is the number.
  `tests/game/physics_freeze_pose.ruu` (fp-a) to (fp-d) and `tests/game/physics_cap_counter.ruu` (cc-a)
  to (cc-b).

- **Behaviour fix: a joint wakes the body it is about to move.** A body asleep on the floor at y 9.0,
  given a distance joint to a static anchor with rest length 1.0, travelled the whole six units to y 3.0
  at 1.6 units per step while reporting asleep true and vy 0.0 at the end of every step. The joint was
  solved; the flag was wrong. `integrate_positions` skips sleeping bodies and the joint position solve
  did not, so the movement was positional. `add_joint` now wakes both ends, which covers every
  `add_*_joint` kind, and `joint_apply_pos` wakes a sleeping body before correcting it, gated on the
  displacement exceeding `SLOP` - measured, a resting joint corrects by 0 and a five-link chain by at
  most 1.88475e-07, so the gate errs loose to keep joint-held islands asleep.
  `tests/game/physics_joint_attach.ruu` (ja-a) to (ja-d).
  Negative result recorded: removing the zeroing pass that 5da9242 added does not isolate anything,
  because forces are integrated for sleeping bodies and nothing zeroes them, so the sleep timer never
  accumulates and the body never sleeps at all.

- **Behaviour fix: removing a joint wakes the bodies it was holding.** `remove_joint` cleared the
  joint's alive flag and nothing else, so a body asleep under that joint stayed asleep and stayed where
  the joint left it, in mid-air. Measured on the interpreter at 1/60 s steps, a box held at y 6.0 by a
  distance joint to a static anchor was still asleep at y 6.0 three hundred steps after the joint was
  removed; with both ends woken it falls to 131.41666666666666, which is 125.41666666666666 of free
  fall, and that matches the same world with the body woken by hand to the bit. A joint that breaks
  already woke both ends; this is the same rule for the other way a joint stops existing.
  `tests/game/physics_joint_remove.ruu` (jr-a) to (jr-d).

- **Behaviour fix: a body woken mid-step no longer misses the forces the step integrated without it.**
  `integrate_forces` skipped sleeping bodies, so a body woken later in the same step (collect_pairs wakes
  it before the solve) entered the solve without that step's gravity while still warm-starting the stored
  support impulse - an impulse that exists only to cancel that gravity. It entered the solve moving up
  0.1635 units/s instead of ~0. Measured on the (ah) scene, crate final x against a never-sleeping
  control: 60 units/s -3.552713678800501e-15 (was -0.011341984490542245), 600 units/s 0.0 (unchanged),
  6000 units/s 0.0 (was -0.02190552150318581), frictionless arm 0.0. Forces are now integrated for
  sleeping bodies too, and a pass before the sleep verdict zeroes their velocity again, so the only
  window where a sleeping body carries a nonzero velocity is between integrate_forces and that pass and
  the sleep timer needs no change. `tests/game/physics_wake.ruu` (wa), (wc), (wd).

- **A character is told which body ran into it and how hard.** `Character` gains `hit_body`,
  `hit_speed` and `hit_impulse`, set by `step_character` on every step: the fastest body closing on
  the disc, the relative normal speed at contact, and that speed times the body's mass. A character is
  not a solver body, so a crate that slides into one passes through it and no contact list mentions
  it; the number a game needs for damage did not exist. Measured: a crate of mass 1 dropped onto a
  still character reports 5.886 units/s, equal to its own velocity to the bit and 1.3% under
  `sqrt(2*g*d)` for the 1.81485 units it fell; a crate at 4 units/s on friction 0.4 reports 1.6456
  after 1.67406 units of runway against `sqrt(v0^2 - 2*mu*g*d)` = 1.6917; a crate that friction stops
  short of the character reports nothing on all 180 frames; a character walking at 3.0 into a wall
  reports 3.0, because the number is relative. `tests/game/physics_impact.ruu`, six cases.

- **Behaviour change: the character controller's default slope threshold moved from -0.75 to -0.643.**
  The field is the y component of the surface normal at the steepest face the controller treats as
  ground, compared inclusively, so -0.75 admitted faces up to 41.4 degrees and -0.643 admits up to 50.
  A 45 degree slope, which a level has, used to read as not grounded on every frame: the character
  reached the face, sat at the right distance from it, and slid back down it. It now climbs it and
  keeps contact while climbing (123 grounded frames of 240 on the interpreter at 3 units a second),
  and a 50 degree face still stops it. A program that relied on the old value stops at 41.4 degrees
  only if it passes `slope` explicitly; one that used the default now climbs a 45 degree slope.

- **Behaviour change: a one-way platform is now one-way for dynamic bodies too.** Until now the one-way
  rule lived only in the cast path, so a crate dropped on a one-way platform was stopped from both
  sides by the solver. `rebuild_pairs` now drops the manifold when the one-way body's normal-y sign
  says the other body is below it: a crate dropped from above rests on the platform, and a crate
  thrown up from below passes through. A program that relied on a one-way body acting as a solid wall
  for dynamic bodies will see those bodies pass through it from below.

- **The save record gained three fields per body (`conv_speed`, `conv_dir_x`, `conv_dir_y`) after `carry_y`.**
  A save written by an older build of this branch will not load into a newer one: the body record is positional
  and the format version is still 1.0. Nothing in a program changes unless it saves and reloads across builds.
## 1.0.2

A release from the release line that fixes the reason Arabic text was not appearing on Android:
`gfxtext::text` anchored a shaped right-to-left line at `(x + w) * 256`, where `w` is already in
1/256 px, so every shaped line drew outside the canvas and painted nothing. The bitmap path was
unaffected, which is why an app with no face loaded looked right and an app with one looked empty.

- **The shaped anchor is fixed** in `engine/gpu/gfxtext.ruu`, and in the reference draw in
  `examples/android-arabic/main.ruu` that had the same expression and was comparing two blank
  canvases.
- **The test that should have caught it can now see.** It drew black ink on the fill colour, which is
  also black, so every checksum was a checksum of an untouched canvas; and it was named `gfxtext`
  while importing `gfxtext`, so the build refused the duplicate module name and no assertion had ever
  run. It now draws in a colour that is not the fill, on canvases of one size, and it fails in both
  blind directions.
- **The Arabic positioning fixtures name their glyphs** instead of counting ids that a face rebuild
  moves. `ttf` gains `glyph_by_name` and `cmap_count`.
- **The wide Arabic asset is audited in CI.** Its three cases needed `uharfbuzz` and `fontTools`, which
  the suite's job did not install, so they had never measured anything; the job installs both and
  proves they import.

The measured memory figures for this line, and what remains open, are in
`docs/RELEASE-NOTES-1.0.2.md`.

## 1.0.1

A patch release that closes one crash. The language, the standard library, the backends and the
command line are unchanged, and `docs/RELEASE-NOTES-1.0.1.md` states the limits that come with it.
The fix is `d43ebb1f`, an ancestor of the tree this release is cut from and not an ancestor of the
`v1.0.0` tag.

- **Fixed: closing the camera segfaulted the app.** The close path freed the frames while its capture
  thread could still be reading them. It now waits for that thread before it frees them, and the
  wrapper dex in this tree was rebuilt with the change, so `ruu build android` produces an app with
  the fix. That dex is `compiler/backend/apk/wrapper/classes.dex`, sha256
  `dcbae3ae98ee27dfe9c66fbca2ff4daf9605030ff5adabcfca558faf862d0f25`, 190,800 bytes; the one beside
  the `v1.0.0` tag is sha256 `8b61e88737363b0872245eb5c07cc961bf8bd579a05f8d81af28ff41516cc0c8`, 190,304
  bytes. That it was built from this tree's Java is checked rather than asserted:
  `tools/wrapper-src-digest.mjs` digests the Java sources to
  `81ccbbd86b30f19e582aeb593fb78e2dbeba4a981cac87ee1ba4ffec636713a9`, the value recorded beside the
  dex in `classes.dex.java-sha256`, and `tests/apk_wrapper_dex.test.js` recomputes it in the bridge
  harness job. The same file beside the `v1.0.0` tag records `4f61ae11ff9f1e31d3ea9f27a1424823fddc0fe8831999514292f145778d300f`,
  so the Java under the wrapper changed between the two tags.
- **The device harness is green on this head.** The device job runs `tools/device-tests-bridge.sh`
  and `tools/device-tests-lifecycle.sh`, the two device scripts this tree contains, and they report
  separately: the bridge script 153 assertions, 0 failed, 4 skipped, 11 unproven, 10 screenshots; the
  lifecycle script 28 passed, 0 failed, 1 unproven. The lifecycle unproven is the two-finger pinch
  and rotate, because `adb shell input` injects a single pointer and the `MotionEvent` never carries
  two. The eleven bridge unproven each name their own reason in the job log - a camera that is a
  test pattern, synthetic sensors, a location fix this image never produced, a stage whose premise
  does not hold for this example - and none of them is counted as a pass.
- **What that green does not cover.** The extended harness on the fix branch (`f013dd2f3`) fails five
  screenshot-evidence assertions, where a picture is byte-identical to an earlier one or the screen
  never changed, and one where a system overlay (`ImmersiveModeConfirmation`) holds input focus. Those
  belong to that branch's harness, not to this tree. They are harness defects rather than product
  failures, and this release neither carries them nor claims to have fixed them.
- **The camera bound, and the branch it was measured on.** 1,220 opens and closes with zero deaths,
  measured by `tools/device-tests-camera-loop.sh` on branch head `f013dd2f3`. That script is not in
  this tree, so the number measures the fix on that branch and not this release tree: one run, one
  x86_64 `android-34 google_apis` emulator, no ARM64 device. By the rule of three, 1,220 clean closes
  cannot exclude a per-close failure rate above about 0.25 percent.
- **Not in this release.** Nothing from the compiler chain (the by-value aggregate and literal frees),
  nothing from the APK ABI-set work, nothing from the `os` platform additions. All of those are
  branches; none of them is in this tree.

- **The ayah number is drawn inside its ring.** U+06DD followed by the ayah number used to draw the
  number beside the ring, because two pieces of lookup machinery were missing: the line was shaped run
  by run, so the number's own (LTR) run never went through GSUB and Amiri's chain context (lookup 29,
  backtrack U+06DD, applying SingleSubst 25) could not fire; and the GPOS reader understood only
  ChainContextPos format 3 while Amiri's placement rule is format 2. The line is now one shaping buffer
  with the run id carried in the feature mask, and chain-context formats 1 and 2 are read. Proved
  against HarfBuzz from the same font: glyph ids exact and positions within 0.5 px at 64 px on the
  ayah strings (`tests/arabic_ayah.test.js`), and the 360-string corpus still matches (`tests/arabic_hb.test.js`).
- **Arabic Extended-A (U+08A0-08FF) where the font has the glyphs.** `shape::is_mark` now classifies the
  44 code points in U+08D3-U+08E1 and U+08E3-U+08FF that are marks (U+08E2 is a format character), so
  they stack on their base instead of drawing at the pen. The `--font-full` build now includes the 38
  code points of that block that Amiri 1.002 carries (U+08A0, U+08AC, U+08B6-U+08BD, U+08D1, U+08E4-U+08FE);
  the other 58 are not in the font and stay absent rather than approximated. The subset grew from 5302 to
  5387 glyphs. New probe corpus `examples/kit-demo-ar/extapos.ruu` (each Amiri mark on two bases, each
  assigned Amiri letter in a joined context) with a HarfBuzz reference: 64 strings, 0 glyph-id and 0
  position differences (`tests/arabic_exta.test.js`). `AMIRI_GLYPHS` in `shape.ruu` is a hardcoded glyph
  count, so a rebuild that changes it used to switch the Arabic tables off silently - the ligature test
  was the only thing that noticed. A mismatch now names itself once on stderr with both counts.
## Unreleased (Arabic block)
- **The ayah number is drawn inside its ring.** U+06DD followed by the ayah number drew the number
  beside an empty space: the ring was listed as a default-ignorable codepoint, so the shaper deleted it
  before the font's chain context (GSUB lookup 29, backtrack U+06DD, applying SingleSubst 25) could see
  it, and the number came out as plain digits. U+06DD is a prepended concatenation mark, which Unicode
  keeps out of Default_Ignorable_Code_Point, and the face draws it - glyph 237, a 1279-unit advance.
  The same list was hiding U+0600-U+0604, the block's other drawn marks, which lost their marks the
  same way. Proved against HarfBuzz from the same font: glyph ids exact and positions within 0.5 px at
  64 px on the ayah and mark strings (`tests/arabic_ayah.test.js`), the 360-string corpus unchanged,
  and `tests/bidi_hidden_list.test.js` now holds the hidden list to the property it claims.
- **Arabic Extended-A (U+08A0-08FF) where the font has the glyphs.** `shape::is_mark` classifies the
  they stack on their base instead of drawing at the pen. The `--font-full` build carries the 38 code
  points of that block that Amiri 1.002 itself has (U+08A0, U+08AC, U+08B6-U+08BD, U+08D1, U+08E4-U+08FE);
  the other 58 are not in the font and stay absent rather than approximated. Probe corpus
  `examples/kit-demo-ar/extapos.ruu` (each Amiri mark on two bases, each assigned Amiri letter in a
  joined context) with a HarfBuzz reference: 0 glyph-id and 0 position differences
  (`tests/arabic_exta.test.js`).
- **One face in every copy, and the tables say which face they belong to.** The font ships in nine
  places and one copy left behind silently cost that app the table-keyed glyph ids; `build` now checks
  every copy in the tree and refuses when they differ, `--sync-tree` writes them all, and
  `tests/font_copies.test.js` shapes the copy an APK embeds against a HarfBuzz reference.

## 1.0.0

First release numbered `1.0.0` (`0.7.0` was the first public one). It ships the work recorded under
the two Unreleased sections below, plus the Android platform surface and the reflection bridge.

- **Android platform services** (`compiler/stdruu/channel.ruu`, 65 public functions over one
  `channel::call` path): alarms with cancel, list and a self-test of the fire path; a timed wake
  lock; vibration; a foreground service; toast; battery and network state; open link and open app;
  save and share; the system file picker, whose picked file is copied into the app's own storage
  and arrives as an event; a live camera (`camera_open`, `camera_seq`, `camera_grab`,
  `camera_still`); five sensors (`accel`, `gyro`, `compass`, `light`, `proximity`); scheduled work
  on JobScheduler; back-press handling; deep links; and `finish()`. The manifest gets only the
  permissions the program's own sources name. Device-confirmed on a realme RMX5070, Android 16
  (API 36): networking (http and https), the text-input widget, the three-button menu and SQLite.
  Host-verified only: the camera, the sensors, the picker, scheduled work and the rest of the
  `channel` calls. `docs/ANDROID_PLATFORM.md` states the level for each call.
- **The reflection bridge** (`compiler/stdruu/androidapi.ruu`): any public Android class, method or
  field by name, batched up to 64 ops per exchange, in-process through JNI with the file channel as
  the fallback, a handle table capped at 128, callbacks through a 4096-event ring buffer, and
  permissions answered as events. Host-verified only - a desktop JVM and a host build; no step of
  it has run on ART. `examples/notify_bridge` posts a notification through it with no Java in the
  wrapper that knows what a notification is.
- **Fixes**: Android apps no longer die on `__emutls_get_address`; a normal app opens straight into
  the program and the report gate appears only in a `--report-gate` build; the wrapper applies the
  edge-to-edge insets and `--full-bleed` opts out; relative paths resolve in the app's files
  directory; a returning app no longer freezes on a stale frame (device result pending); the
  wrapper dex is rebuilt from the Java in `wrapper/dev/` and a test fails when the two drift apart;
  `Vec<Vec>` and a `Vec` passed to a closure are freed; two externs for one C symbol with different
  signatures are refused instead of compiling a wrong-ABI call.

## Unreleased (build 53)

- **`net::` TLS builds for Android, one BearSSL archive per ABI.**
  `compiler/backend/vendor/bearssl/build.sh` with no arguments builds the archives a checkout can
  use - `libbearssl-host.a`, `libbearssl-android-arm64.a` (aarch64-linux-android) and
  `libbearssl-android-x86_64.a` (x86_64-linux-android) - and the two Android ones are named for
  their ABI, so an arm64 object cannot be handed to an x86_64 library. The three-argument form is
  unchanged. `ruu build android` links the archive for the ABI it is building, so an app that calls
  `net::https_get` builds for both arm64-v8a and x86_64. `tests/android_tls.test.js` is the
  measurement: it builds the archives from the vendored sources when they are absent, reads both
  ABIs' `lib/<abi>/libprogram.so` out of the APK, and holds the P-256 group order and base point and
  the ecdsa-with-SHA256 and sha256WithRSA OIDs against the vendored sources rather than against
  copies of them. Controls in the same file: every object in each archive is that ABI's machine; the
  same app without TLS carries none of that crypto and is 144,000 bytes (arm64) and 178,272
  (x86_64) smaller; and a git worktree, which has no archives because they are gitignored, refuses
  a TLS build by name before the linker while a program without TLS builds there and writes no
  archive. Measured 2026-12-07: 4,578,620 bytes for the arm64 archive and 4,490,756 for x86_64, 275
  objects each; 750,920 and 806,336 bytes of `.so` for the https app against 606,920 and 628,064
  without TLS. Proven in the `.so`, not on a device: no TLS handshake has been made from a phone by
  these tools, and `docs/ANDROID_PLATFORM.md` says so. v53 only.

## Unreleased (build 52)

- **The shipped Arabic font covers the whole Arabic block, so Quranic text renders.** The kit
  font was the default kit charset (4168 glyphs, 299,496-byte TTF, 1140 cmap entries), which left
  U+06DD (end of ayah), U+06DE (rub el hizb), U+06E5, U+06E6 and U+06E9 (place of sajdah) drawing
  as empty boxes: 226 of the 256 Arabic block code points were present and 19 of the 24 Quranic
  annotation signs. The shipped font is now the `--font-full` build generated by
  `tools/gen_arabic_tables.py`: 5302 glyphs, a 362,364-byte TTF (+62,868 bytes, +21.0%) and a
  484,216-byte `font_data.ruu` (+83,992 bytes, +21.0%), 255 of 256 in the Arabic block (Amiri
  1.002 has no U+0605) and 24 of 24 Quranic signs. The layout tables are the ones the generator
  already emitted (GSUB ccmp/init/medi/fina/liga/locl/rlig, GPOS curs/kern/mark/mkmk, composites
  kept); `arabic_data.ruu`, `liga_data.ruu`, `kern_data.ruu` and `mark_data.ruu` were regenerated
  with it because their glyph ids moved, and `AMIRI_GLYPHS` in `shape.ruu` is the new count. The
  generator gained two fixes the wider charset needed: its shadda+fatha anchor assertion resolved
  the pair by glyph name instead of by the default charset's ids 79 and 1166, and its
  mark-on-punctuation probe skips U+061C, a directional format control HarfBuzz substitutes a
  space glyph for. Regenerating the default charset with the edited generator still reproduces
  the old font and tables byte for byte. Arabic Extended-A U+08A0-08FF is still absent: Amiri
  1.002 has only 38 of its 96 code points and the shaper does not classify Extended-A marks, so
  they would draw misplaced rather than stack.

- **The interpreter and the `js` backend speak `https`, with verification on.** `net::https_get` and
  `net::https_get_ms` used to answer `net::unsupported_scheme` on those two surfaces while the
  native `llvm` targets answered them over BearSSL, so a program that worked when built did not run
  under `ruu run`. Both now use Node's TLS client, with the chain validated and the certificate
  checked against the url's host: Node's bundled roots, plus the PEM files in `RUU_TLS_CA_DIR` when
  it is set, which is the same variable the native backend reads, so one fixture CA covers every
  backend. A failed handshake or a rejected certificate is `net::tls`, the same code as native, and
  a request is still never downgraded from https to http. The same certificates decide the
  interpreter, the `js` backend and native llvm in `tests/tls_https.test.js`: trusted, untrusted,
  wrong name, and a plain HTTP server on a TLS port. A failure says the same sentence on every
  backend: `the TLS handshake with host:port failed` when the handshake itself failed, and `the
  certificate for host:port was rejected` when the chain or the name was refused. The native
  runtime used to put BearSSL's engine number in the first one (`TLS error 3 talking to ...`), which
  no program can act on, is exposed nowhere else, and the other two backends cannot produce.

- **A `net::` call takes its own wait, and a wait that runs out is `std::timeout`.** `net::http_get_ms(url,
  ms)`, `net::http_post_ms(url, body, ms)` and `net::https_get_ms(url, ms)` wait a whole number of
  milliseconds from 1 to 600000; the plain three keep the 10 second default, which is documented as
  the default they pass on. The wait is set on the socket for that request (`SO_RCVTIMEO` and
  `SO_SNDTIMEO`, with the connect non-blocking under a poll on the same deadline), so it covers the
  connect, the send and the reply together: a server that accepts and never answers, and one that
  sends a header and then stalls mid-body, run out at the same deadline. `net::timeout` is gone: the
  code is `std::timeout` on every backend, and the message says how long the call waited (`no
  complete response within 200 ms`), which is what makes a program that quietly used the default
  fail its test. A wait outside 1..600000 is `std::bad_arg` and opens no socket. Six cases in
  `tests/net_timeout.test.js` run on the interpreter, the js backend and native llvm: a server that
  answers inside the wait, a connect that never sends a first byte, a gap longer than the wait
  mid-body, a refused port (`net::connect`, never a timeout), and the two bad waits. The same file
  checks the net codes the docs list against the strings the three implementations raise.
  Two codes moved with this, both because one condition should have one code: `net::tcp_connect`
  answers `std::bad_arg` for a port outside 1..65535 (it answered `net::bad_arg`), and the browser
  build answers `net::unsupported_backend` for a net call it cannot serve (it answered
  `net::unsupported`). A caller that catches `std::bad_arg`, or `net::unsupported_backend`, now
  gets both without having to know which namespace a particular function picked.

- **The three opt-in `<application>` attributes reach both outputs, and a soft-input mode is the
  int Android reads.** `--allow-backup`/`--no-allow-backup`, `--large-heap` and `--soft-input` (and
  the same keys in `ruu.json`) were accepted from the day they were added, documented as opt-in, and
  dropped in `buildAndroid` before the manifest spec was assembled: neither the APK nor the bundle
  carried them and neither output said so, so a project asking for a large heap got the same app as
  one that did not. `--soft-input=adjustResize` had a second defect: a name was written straight
  into `android:windowSoftInputMode`, which is an int of `LayoutParams` flags, so a misspelling
  encoded a different mode instead of failing. The three now reach the one spec both writers read
  (the APK's binary manifest and the bundle's protobuf one), a name is mapped to its flag value
  (`adjustResize` is 0x10), an unknown name is refused with the list of real ones, and a test builds
  the APK and the bundle from one project and reads the attribute back out of each.

- **The android build's own switches reach the build.** `--no-fullscreen`, `--allow-backup`,
  `--no-allow-backup`, `--large-heap` and `--soft-input` were in the usage line and in the code that
  reads them, but the argument parser rejected every one as `unknown option` because they were never
  added to its list of known flags: from the command line the switches did not exist, and only a
  `ruu.json` beside the program could set them. `--no-fullscreen` was in the list of flags that take
  no value and still refused, and the other three were listed as value-taking, so even a parser that
  knew them would have demanded `--large-heap=<something>`. All five parse now, a value on a switch
  is refused by name, and a test runs the real command line with each documented switch.

- **A flag the usage text offers is a flag the parser accepts, and a test now says so.** The five
  android switches fixed above were one instance of a class: three hand-maintained lists
  (`KNOWN_FLAGS`, `NO_VALUE_FLAGS` and a value list built inside the loop) decided what the command
  line accepted, and nothing compared them with what the help printed. They are now one table,
  `FLAGS`, with switches, value flags and literal spellings; `tests/cli_flags.test.js` runs the real
  CLI, reads every usage block it prints, extracts every advertised flag and asserts both directions
  for each one: the documented form is accepted, and the wrong form is refused by name (`--flag`
  without a value, `--flag=x` on a switch). Adding a flag to a usage line without teaching the
  parser about it turns that test red.

  **Behaviour change:** an empty value is now a usage error for every flag that takes one
  (`--out=`, `--package=`, `--permission=`), not only for the seven names a second hardcoded list
  happened to cover. `--allow=` keeps its meaning: it is the deny-all grant, not an empty value.

- **The `<queries>` element covers the implicit intents the program fires.** Two mistakes kept it
  empty for four channels. The source scan that decides which channels a program reaches only looked
  at the ones that need a permission or a component, so `pick`, `share`, `camera_capture` and
  `open_url` — which ask for nothing in the manifest except the intent that lets them resolve — were
  never in the list; and the intent table was keyed by the wrapper's service names (`camcap`, `open`)
  rather than the Ruu functions a program writes (`camera_capture`, `open_url`), so even a listed
  channel matched nothing. On API 30+ package visibility filters implicit resolution, so the wrapper
  fired an intent the platform had filtered out and the program saw `no_handler` for an app that was
  installed and callable. Both writers read the same table and both now emit
  `<queries><intent>` for IMAGE_CAPTURE, GET_CONTENT, CREATE_DOCUMENT, SEND and VIEW (http and
  https). The test that was supposed to catch this grepped `build_android.js` for the shape of a call
  instead of reading the artifacts, so it went red on a refactor while the outputs were wrong; it
  builds the APK and the bundle now and reads the actions out of each.

- **SQLite compiles again, and every bundled module is type-checked on every run.** `query_one` in
  `compiler/stdruu/sqlite.ruu` copied a `Row` out of a `Vec` (`let first: ?Row = rows[0];`), which the
  ownership checker refuses, so the module itself did not type-check: every program with
  `import sqlite;` failed to build, on every target, and the failure was reported inside the stdlib
  file rather than at the program's own line. It takes the row out with `remove(0)` now, and
  `tests/sqlite/main.ruu` borrows the rows it reads instead of moving them out. The reason nobody
  noticed is that no example imports sqlite and the one test that does had been red long enough to
  read as background noise, so `tests/stdlib_modules.test.js` now imports every module in
  `compiler/stdruu` in one program on every run: a module that stops compiling turns the suite red
  whether or not anything uses it.
- **Relative paths resolve against the directory you run from, in `ruu run` and in a built
  artifact alike.** `ruu run` and `ruu test` used to give `fs::` the program's own directory as its
  filesystem root, while a built artifact used the working directory. A program that read
  `"data.txt"` in development therefore read a different file - or none - once it was built, which
  is the kind of difference a user meets once, after everything worked, at the worst moment. The
  default is now the working directory on both sides, matching every language a user already knows.
  `--fs-root=program` restores the old behaviour for a program that wants its own directory, and
  `tests/fs_root_parity.test.js` runs the same program both ways and requires the same file.

- **Grapheme clusters follow the Unicode version, and Unicode 17.0 narrowed
  Extended_Pictographic.** `unicode::grapheme_len` and `unicode::graphemes` are generated from
  UCD 17.0.0. The property narrowed from 3,537 to 2,848 code points: symbols that live in the emoji
  blocks without being emoji - chess pieces, plain playing cards, mahjong tiles, dominoes and a
  tail of symbols - are no longer pictographic, so an emoji ZWJ sequence built on one of them
  counts as two clusters where it counted as one before (U+1F468 U+200D U+1F0A1 is 2 now, was 1).
  Real RGI emoji keep the property, including U+1F004 and U+1F0CF in the same blocks. Whether your
  text is affected depends on one thing: the narrowing is only visible through ZWJ. A symbol plus a
  variation selector still joins into one cluster (GB9 does not consult Extended_Pictographic), so a
  chess king and a variation selector together are unchanged; a ZWJ sequence built on that same
  symbol is where the count moves from one to two. `tests/stdruu/grapheme_versions.ruu` pins both sides.
  All generated tables now come from UCD 17.0.0 through committed generators.

- **A console transcript is a session the build runs.** The shell sessions on
  `docs/REFERENCE.md` and `docs/PACKAGES.md` (`$ ruu run hello.ruu` and the text under it) were the
  last place a page could show a command nothing executed. `tests/docs_transcripts.test.js` now
  runs every one of them in a scratch directory with this tree's `ruu` on the PATH, in page order,
  and fails unless the output is what the page shows. A `$ cat FILE` line creates the file the
  session shows, so the steps after it are real and a later `$ cat` of the same file checks what
  changed it; `$ echo $?` checks the exit status the page claims; `...` marks an elision. All
  fourteen run. A transcript runs with no zig on the PATH and `RUU_ZIG` unset, so the two blocks
  that state what a machine without a native toolchain prints say the same thing on every machine,
  and the two `ruu add` examples now show the packages they start from. `console illustrative`
  remains for a transcript that cannot be run at all; no block on these pages needs it. Three blocks were wrong:
  the shadowed-binding diagnostic showed a `/path/to/` placeholder and dropped the line and caret
  the compiler prints, the package walkthrough started from a manifest and an entry file the page
  never showed, and it then used `main.ruu` for a program that imports `util` while an earlier
  block on the same page showed `main.ruu` holding something else, so that example's program is
  `app.ruu` now. A page that shows one file with two contents is exactly that bug, so a block that
  restates a file says so with the `console restages` label (the package conflict does, and the
  test fails if a block claims the label without restating anything); a difference with no such
  label fails the run, naming the page, the file and the two blocks, because the label is the only
  way to show one file twice and it has to be true.

- **Every code block in every page is compiled, or says why it is not.** `tests/docs_examples.test.js`
  compiled only the fences that happened to be labelled `ruu`, so a fence with no language, or one
  labelled `ruu-fail`, was never run: 30 refused programs on these pages had no test at all, and a
  block whose text merely contained the word "error" was allowed to fail. Every fence in `docs/`
  and `README.md` now says what it is (`ruu`, `ruu check`, `ruu-fail`, `ruu fragment`, `text`,
  `sh`, `ebnf`, `console`), every program is compiled, and a `ruu-fail` block has to fail with the
  diagnostic printed under it. Sixteen fences carried no language; three examples were wrong as
  shown: the `unless!` macro on `docs/MACROS.md` was used at the top level, where an expansion to
  `if` is not a declaration (E0400), the `Result<T>` sketch on `docs/REFERENCE.md` was paired with
  an unrelated output block, and the `money` and `result` blocks on `docs/TYPES.md` were shown as
  refused while labelled as if they compiled. The file went from 96 cases to 129.

- **A closure's capture lives as long as the closure, not as long as the statement.** `var f: fn() ->
  uint64 = || a.len(); { let b = Vec::new(); f = || b.len(); } print(to_string(f()));` was accepted
  and printed the dead value (2 for a Copy capture, 0 for one that owns a buffer). A capture is now
  recorded where the closure is stored, and the block that declared the captured binding marks the
  holder at its exit, so the first call after the block is `error[E0707]`: `'f' captures 'b', which
  died at the end of its block`. Calling it inside the block, or capturing only what outlives it,
  is unaffected. Found by `tools/fuzz_ownership.mjs`, which asked whether the checker accepts a
  program the model says it must refuse and what that program then does; it went from three holes
  to none, and the 368-file sweep did not move.
- **`physics` replaces `physics2d`: a full 2D rigid-body engine in plain Ruu.** `compiler/stdruu/physics.ruu`
  is a first-class module, not a demo: rigid bodies with position, rotation, mass and inertia; circle,
  box and convex polygon shapes (3 to 8 vertices); a sweep-and-prune broadphase over swept AABBs that
  sorts pair keys instead of testing every pair; real contact manifolds for circle-circle, polygon-circle
  and polygon-polygon (reference and incident face clipping, up to two points, feature ids); a
  sequential-impulse solver with restitution, per-point friction, warm starting, a 2x2 block contact
  solve for stable stacks and a separate position solver with slop; distance, revolute, prismatic and
  weld joints with limits and motors; speculative contacts from the swept bounds; substepped CCD for
  fast bodies; sleeping by union-find islands; and a fixed timestep accumulator with `alpha()`.
  Deterministic: the same calls produce bit-identical results on the interpreter and on every backend.
  `physics2d` is gone and `mini_core`, `mini_game`, `physlab` and the game docs now use `physics`.
  See docs/GAME_PHYSICS.md, tests/game/physics_world.ruu, tests/game/physics_joints.ruu and
  tests/game/physics_bench.ruu.

- **A reference cannot outlive the value it borrows.** `var out = &a; { let b = Vec::from([2, 3]);
  out = &b; } print(to_string(out.len()));` was accepted, and `out` names a dead value from the
  moment the block ends: E0703 said that for `return`, and nothing said it for a block. E0707
  reports the first read, write or call argument of a reference whose borrowed value died with its
  block, and accepts the three shapes that are fine - reading it inside the block, declaring the
  value outside it, rebinding the reference before the first read. A reference stored through a
  reference (`fn stash(h: &mut Holder, r: &Vec<int32>) { h.r = r; }`) is refused for the same
  reason: it hands the borrow to whoever owns the memory the parameter points at. A live reference
  passed to a function is still allowed on purpose, and docs/REFERENCE.md says what that leaves open.
  What this does not change: no backend frees the value today, because a borrowed local is excluded
  from the llvm scope-end free, so such a program reads and leaks rather than crashing. The check is
  what makes the rule true instead of an accident of one analysis.
  `examples/kit-demo` and `examples/kit-demo-ar` had the other side of the previous entry:
  `let foot0 = chrome.children[2]` copied a struct with a Vec field out of a Vec to read two
  fields of it, which E0704 refuses, and now borrows the element.

- **An element cannot be moved out of the container that owns it.** `let w = v[0]` on a
  `Vec<Vec<int32>>` was accepted and left two names for one buffer: the interpreter handed back a
  shallow copy and the code generator loaded the element's header, so the two names owned one buffer
  that the model gives to exactly one owner. E0704 refuses the move now and says what to write instead: borrow it
  (`&v[i]`), or take it out with `v.remove(i)`. A `Copy` element is still a plain read, and reading,
  borrowing or assigning an element in place is unchanged.

- **A write into a value that was moved away is the error, not the later read.** After `let w = b;`
  the checker refused `print(to_string(b.n))` and accepted `b.n = 2;`, a write into the copy the move
  had already given away: it was reported only if `w.n` was read afterwards, and never if it was not.
  E0700 points at the write now, and at `b.n += 1` with it. Putting a moved field back
  (`b.items = Vec::new()`) and assigning the moved value whole still bring it back, which is how a
  value that was moved out comes back.

- **`fullBleed` is a `ruu.json` key.** `--full-bleed` was the only way to ask for a full-bleed
  surface, so a project built from its own config - a zip project, or the `ruu.json` beside the entry
  - lost it silently and got it back only when the right flag was typed. `fullBleed: true` is a known
  key now, checked like `fullscreen` (a non-boolean is `manifest.bad_full_bleed`, not a silent
  false), and it reaches both outputs: the APK's `assets/ruu_fullbleed` and the bundle's
  `base/assets/ruu_fullbleed`. The flag still wins when both are given.

- **`--type=release-aab` builds the same app as the APK from the same project.** `buildAab` was
  handed `orientation`, `minSdk` and `targetSdk` and read none of them: it wrote its own manifest
  spec that named no orientation and no SDK range, so a `ruu.json` asking for landscape or for
  `minSdk: 21` built one app as an APK and a different app as a bundle, with nothing in either
  output saying so and `minSdk` falling back to 24. `--full-bleed` and `--report-gate` were dropped
  the same way: the APK carried the `assets/` markers the wrapper reads by name and the bundle did
  not, so a full-bleed project lost its full bleed depending on which button was pressed. The
  manifest is now one object, `manifestSpec`, that both writers read, the markers come from one
  table, `BUILD_ASSETS`, and `tests/aab_options.test.js` builds both outputs from one project and
  compares them attribute by attribute (the only permitted difference is `debuggable` and
  `extractNativeLibs`, which belong to the APK alone). What that test does not prove: that
  bundletool accepts the bundle and that the app runs - the `.so` needs zig and installing it needs
  a device, so the llvm emit is stubbed and everything after it is the real code.

- **A borrow ends with the block that declared it.** Two false positives, both from a borrow whose
  binding the block never uses again: with no last use the borrow looked live to the end of the
  enclosing block, so `{ let r = &x; } x = 2;` was refused with E0705 for a borrow nothing outside
  the block can name, and `while c { let r = &x; if d { break; } }` left `x` borrowed after the
  loop because the borrow reached the loop exit through `break`. Both are gone. A borrow the
  block's own value carries out is handed to whatever binds that value, so
  `let y = { let r = &x; r }; x = 2;` is still refused, and a borrow owned by an outer binding still
  reaches the loop exit. `tests/ownership.test.js` pins both directions.
- **One APK now carries `lib/arm64-v8a/libprogram.so` and `lib/x86_64/libprogram.so`, so the same
  APK installs and runs natively on an x86_64 emulator image as well as on an arm64 phone.** An
  arm64-only APK on an x86_64 image ran only through Google's ARM translation layer (and cost a
  translation on every call), and a `google_atd` image, which is far lighter and has no launcher to
  ANR, refused it outright: `INSTALL_FAILED_NO_MATCHING_ABIS`, failed to extract native libraries,
  res=-113. The x86_64 library is a real ELF64 x86-64 shared object with the same JNI entry
  points, the same DT_NEEDED set (libc/libm/liblog/libdl, plus libandroid/libEGL/libGLESv2 for
  drawing) and the same `--jni-class` symbols. arm64 is unchanged: the same program built by the
  previous tree produces a byte-identical `lib/arm64-v8a/libprogram.so`, which
  `tests/android_abi.test.js` and a direct comparison of the two builds confirm. Nothing changed
  in `ruu.json` or in the CLI's flags; the build prints one new line naming the ABIs it packaged.
  The vendored C archives are per ABI (`lib<name>-android.a` is arm64, `lib<name>-android-x86_64.a`
  is the emulator's) and every `build.sh` now builds both; a checkout that has only the arm64 ones
  still produces the arm64-only APK, with a line saying why. The emulator workflow gained a
  `system_image` input: dispatch it with `google_atd` to prove the x86_64 library on the image that
  cannot run arm64 code at all.

- **A project zip's size limits now count the bytes that come out, not the bytes a header
  claims.** `ruu build android <project>.zip` checked each entry's declared uncompressed size and
  then inflated with no ceiling at all, so a zip could declare 10 bytes for an entry whose deflate
  stream expanded to hundreds of megabytes: a 261,031-byte zip returned a 268,435,456-byte buffer
  with no error, past both the 64 MiB per-file and the 256 MiB total limit. Inflate now runs with
  `maxOutputLength` set to the smaller of the per-file limit and what is left of the total budget,
  both limits count produced bytes, and an entry whose header and data disagree is refused rather
  than handed back (`zip.entry_too_large`, `zip.total_too_large`, and the new
  `zip.size_mismatch`). `tests/android_project.test.js` pins a 1,048,576-byte stream under a
  10-byte header, a header that hides 1,048,576 produced bytes behind 524,298 declared ones, an
  entry whose header and data disagree, and an honest deflated entry that still reads.

- **Composite literals now take their element types from the context they are written in.**
  `let x: int64 = 1` and `let o: ?int64 = 1` worked, but `let t: ?(int64, int64) = (1, 2)` and
  `let a: ?[int64; 2] = [1, 2]` were refused with E0200 "expected ?(int64, int64), found
  (int32, int32)" at the literal: a tuple or array literal fell back to its int32 defaults
  instead of reading the element types from the optional it was assigned to, so the language
  looked inconsistent for a reason no reader could see. Both type-check now, so optional tuples
  and arrays no longer need explicit casts. `tests/optional_composite_literals.test.js` pins one
  case per hole on the interpreter, `js`, `llvm` and `wasm`, with the scalar and string cases
  kept as controls.

- **Docs re-checked against this tree, and two gaps closed.** README gains a section on native
  builds, `ruu build android` and binding a C library with `extern "C"` plus `--link` (the
  checker requires the call inside `unsafe`, E0310, and `ruu run` refuses it with a located
  `[extern]` trap that names the llvm backend). Numbers and coverage statements corrected to
  this tree: 384 test files, 224 conformance programs, and the 231 programs in the conformance
  matrix (693 cells, all PASS; the tree now holds 242 programs, so 11 conformance programs are not
  in that recorded run), and all 231 in the matrix lowered by the llvm/wasm code generator. The
  `string::to_upper` refusal example in REFERENCE.md was stale (it is lowered now); the
  `llvm`/`wasm` leak sentence in BACKENDS.md and the leak headline in STABILITY.md now match
  the measurements; the `<repository>` placeholders in README and RELEASING.md carry the real
  URL. The leak paragraphs in README and STABILITY now say what is measured: the ten shapes
  `tools/leak-check.mjs` covers at zero on both backends, a string passed to a function freed, and
  the last two shapes fixed on the current tree (measured by core), a `Vec` of `Vec` (223 B per
  iteration native and 503,382,016 B of wasm heap at 1M, now 0 and a flat 33,619,968 B) and a
  `Vec` passed to a closure (112 B native and 234,946,560 B wasm, now 0 and flat). The error table in AI-GUIDE.md
  now quotes the messages the compiler actually prints (E0300 for a write to a `let`, E0700 for a
  use after move, E0310 for a foreign call outside `unsafe`, `fs::outside_root`, `[overflow]`) and
  names `fs::read_text`, `net::http_get` and `fs::write_text` where it had names that do not
  exist; MACROS.md's `ident` example uses `math::abs_int`, which returns a `Result<int64>`.

- **Kit RTL font: `--font-full` generation option for the full Arabic coverage.**
  `tools/gen_arabic_tables.py build` now emits the kit font modules from a two-phase layout
  closure subset (GSUB/GPOS/GDEF kept, composites kept) and takes `--font-full`: the default kit
  charset is 4168 glyphs (~300 KB embedded), the full 0600-06FF plus Supplement closure is 5302
  glyphs (~360 KB embedded), for apps that need Quranic text and the rare marks. Default
  unchanged; regenerating the default modules reproduces the shipped font byte for byte.
- **Hardening: an exception inside the wrapper's init() before its first logged step now reaches
  logcat and files/crashlog.txt, not only the on-screen trace view.** The INIT FAILED catch in
  MainActivity.onCreate routes through appendLog() as well as note(); previously such a failure
  was invisible from logcat and indistinguishable from an activity that never ran. Audit showed
  nothing before the first step can realistically throw, so this is hardening, not a bug fix.
  Wrapper dex regenerated. v52 only; v51b keeps its certified wrapper.
- **Relative paths on Android resolve in the app's files directory, not "/".** An app's working
  directory on Android is "/", so `fs::write_text("out.txt")` or `sqlite::open("app.db")`
  silently became "/out.txt" / "/app.db" and failed with EACCES/CANTOPEN; the sqlite emulator
  run surfaced it as `sql::open: unable to open database file`. The runtime now chdir()s to the
  app files directory (the GFX_DIR directory, set from /proc/self/cmdline) at startup, so a
  relative path does what the same program does on the host. Android-only; host and wasm are
  unchanged. `tests/sqlite/roundtrip.ruu` (relative) covers the fix, `roundtrip_abs.ruu`
  (GFX_DIR-absolute) is the control. v52 only.

## Unreleased (build 51)

Labels: host-verified means built and run on the build machine; device-verified means he ran it on his phone.

- **Android apps no longer die with `__emutls_get_address`.** The Android compile now passes
  `-fno-emulated-tls` for program.ll and the runtime, and the APK builder refuses to package a
  `.so` that still needs `__emutls_get_address`. Reproduced by forcing emulated TLS; host-verified
  only, not yet confirmed on his toolchain. `tests/android_no_emutls.test.js`.
- **A normal app opens straight into the program.** The black report gate (load / surface / run)
  appears only in an APK built with `--report-gate`; autorun bypasses it; it still shows if the
  library fails to load. `tests/apk_default_no_gate.test.js`. The emulator workflows need
  `--report-gate`.
- **Edge-to-edge on targetSdk 35 and up.** The wrapper pads the app by the system bars and cutout;
  `--full-bleed` opts out. New `screen` module: `area()`, `insets()`, `full_bleed()`, `available()`.
  The wrapper logs the first 12 touch-downs (raw, local, root and surface origin, insets) to
  files/crashlog.txt and logcat (the wrapper log). `tests/kit_hit_space.test.js` pins draw space and hit space as the same space. Host-verified;
  inset numbers on API 36 still need one tap on a `--report-gate` build.
- **Leaks: zero measured on all seven shapes (vecint, vecgrow, string, vecstring, structstring,
  closurevec, movevec), native and wasm.** Closure, `Vec`, string frees, `move`-closure captured
  `Vec` copies, and wasm `Vec::from` array-literal temps. Method: `tests/leak_zero.test.js` runs
  every shape at 1M and 4M iterations on both backends and fails if peak memory grows more than
  1 MiB (a 1 B/iter leak would add 3 MiB); it fails on the pre-fix `move` closure code
  (about 96 B/iter). The older `tools/leak-check.mjs` n=100000 report has a noise floor of a few
  B/iter and an 8 B/iter threshold, so a small reading from it alone is not a leak.
- **Two externs for one C symbol with different signatures are refused** instead of compiling a
  wrong-ABI call; identical ones still build. AI guide fixed. `tests/extern_dup_sig.test.js`.
- **`ruu build android main.ruu` reads the `ruu.json` beside it**, flags override.
  `tests/apk_beside_manifest.test.js`.
- **STDLIB and ANDROID_PLATFORM wording**: Android has sockets; device-confirmed networking,
  text input, menu and SQLite stated as his results on RMX5070, API 36.
- **The "native returned; drawing" bar is gone from a normal build.** The wrapper's autorun path
  forced the status strip on (`forceStrip = true`, MainActivity.java), and since a default build
  now autoruns, every app showed it. It is on only with `--report-gate`; failures still show.
- **Leaving the app and coming back no longer freezes on a stale or blank frame (device result
  pending).** The UI thread used to destroy the EGL surface while the render thread held the
  context, and a program that repaints only on change never redrew into the new window. Now the UI
  thread only records the window; the render thread applies it at its next gfx call, and
  `ruu_gfx_sleep` repaints the last blitted canvas once per surface change.
  `tests/android_lifecycle.test.js` checks structure only. Not run on a device or emulator.
- **AI-GUIDE** section 3 is seven complete programs; every example is compiled by
  `tests/docs_examples.test.js`.

## Build 50

(Build 50 entries follow.)

## Build 50

- **`Vec<string>` is freed at scope end.** The free rule in the `llvm` and `wasm` backends only
  accepted a `Vec` of scalars, so a `Vec<string>` local leaked its element buffer and block on
  every call: measured 113.7 B per iteration natively and about 134 B on wasm. The rule now accepts
  a `Vec` of strings too, which is sound because the element buffer holds borrowed pointers, so
  freeing it never frees an element. Measured after the fix: 2.6 B per iteration on both backends.
  `tests/leak_zero.test.js` now requires it to be zero.
- **The EPIPE tests match the 141 rule.** `tests/pipe_close.test.js` and `tests/llvm_sigpipe.test.js`
  still asserted exit 0 when a reader closed the pipe, which the EPIPE change (141, quietly)
  contradicts; both now assert 141 and keep their quiet-stderr checks, and `epipe_exit` is in
  `tests/smoke.txt`. `docs/DEVICE-BUILDS.md` no longer names an internal command for the signing
  key: it says the owner keeps the keystore in their own secret store and the build agent reads it
  with their approval.
- **The Android wrapper's autorun never shipped, because `compiler/backend/apk/wrapper/classes.dex`
  is a checked-in artifact.** The APK builder copies that dex into every APK byte for byte, so a
  Java edit without a rebuild changes nothing: `am start --es ruu_mode program` reached the app and
  every mode showed the report gate. `tools/build-wrapper.sh` rebuilds the dex from the Java in
  `wrapper/dev/`, prints its sha256 and fails unless the dex contains the autorun strings, and
  `tests/apk_wrapper_dex.test.js` fails with "the wrapper source and the shipped dex disagree"
  when the two drift apart. `docs/ANDROID_PLATFORM.md` documents both.
- **The wrapper menu lays out above the log.** The three buttons are added before the ScrollView,
  which takes the remaining height with weight 1, so all three are visible without scrolling; a
  uiautomator dump of the old layout reported the third button at `[0,0][0,0]`.
- **The wrapper also autoruns from `files/autorun.txt`**, for a package that cannot be launched
  with extras, and every log line now goes to logcat (`Log.i("ruu", ...)`) as well as to the on
  screen log, so a stage marker can be read with `adb logcat` instead of a screenshot.
- **`tools/emu.sh` fails hard.** A stage with no autorun marker and no scene frame is an error, the
  tap fallback is tried once and also fails the run, an empty screenshot is an error, and a failed
  stage writes `$SHOTS/<tag>-dump.txt` (am start output, activity state, pid, logcat, app files).
- **`tools/leak-check.mjs` measures memory growth per iteration.** Peak RSS comes from the kernel's
  own accounting for one child run at n and at 2n, so nothing depends on a sampling rate: the
  native backend frees the shapes it claims to free (0.9, -0.6, -0.0 B per iteration) and leaks
  what `docs/STABILITY.md` says it leaks (113.7 B for a `Vec<string>` push, 158.6 B for a closure
  capturing a `Vec`). `tests/leak_zero.test.js` pins the freed shapes at zero.
- **`AGENTS.md` and `docs/AI-GUIDE.md`**: a self-teaching guide for an AI or a new developer, with
  the syntax cheat sheet, the module list, the commands, how to build an APK, the common mistakes
  and the honest limits, plus `examples/todo-app/` - a three-screen app with a model, unit tests
  and a host self test - and `tests/ai_guide.test.js`, which runs the guide's commands.

## 0.7.0

- Android GL apps: `ruu_gfx_surface_gen()` reports how many times the wrapper has handed the
program a surface. A repaint loop cannot use `ruu_gfx_ready()` for that (ready() brings the
surface up itself, so it always answers 1 and the "it was down" edge never happens), which left a
recreated window showing the previous frame instead of redrawing the scene. `docs/ANDROID_PLATFORM.md`
documents it and `tests/gfx_surface_gen.test.js` pins it on the host.
- Android C interop: a library compiled with `zig cc` (Debug mode, UBSan on) referenced
`__ubsan_handle_*`, and no UBSan runtime exists for `aarch64-linux-android`, so the strict
Android link failed with raw `ld.lld: undefined symbol` output. The build now names the library,
says why, and gives the way out (`-fno-sanitize=undefined`); `docs/C_ABI.md` documents the flag
in the Termux and Android section.
- `ruu build android` for a program that does not use the graphics engine: the runtime called
`ruu_gfx_auto_present` from `ruu_run` unconditionally, but that function is only compiled into the
gfx block, so the cross-compile failed to link (`undefined symbol: ruu_gfx_auto_present`) for every
plain JNI app. The symbol is now weak and called only when it resolved; a gfx program still gets
the auto-present diagnostic.
- `docs/KIT.md`: the kit UI modules (`kit`, `kitdraw`, `kitscroll`, `kitscrolldraw`, `kitbutton`,
`kittext`, `kittext_gpu`) were documented only in their source headers. The page covers the layout
model (fill weights, hug measured on the parent's axes, cross stretch), hit testing, themes and
RTL, the scroll offset and fling rules, the button state machine, the text-metrics injection
contract, and the Android present path (`ruu_gfx_ready` before reading the surface size).
`docs/STDLIB.md` points to it, and gained the `img::` and `text::` sections it was missing
(both are llvm-only: the interpreter and js backends trap with `<ns>::unsupported_backend` and
the wasm build fails at link).
- `ruu_gfx_blit_rect(x, y, w, h)`: nearest-sampled scaled present for a CPU canvas, and
`ruu_gfx_blit`/`ruu_gfx_swap` bring EGL up themselves instead of returning 0 when a program never
called `ruu_gfx_ready` (a program that only blitted and swapped ran, reported frames and showed a
black screen). kit-demo presents its 360x640 logical screen at an integer scale, so it fills a
phone screen; its chrome footer sits at the bottom of the screen instead of under the header,
where the content viewport used to draw over it and leave a clipped glyph at the left edge.
- `ruu build android`: `classes.dex` is the prebuilt wrapper used verbatim. The wrapper keeps its
own package (`dev.ruu.app0`), the manifest names the activity by full class name and the `.so`
exports `Java_dev_ruu_app0_Program_run`, so `--package` no longer rewrites any dex byte. Every app
whose package name was not the same length as the wrapper placeholder used to die on the phone
before its first line: the rewrite appended `string_data` items after `map_list`, which the dex
format forbids. `tests/android_dex.test.js` checks the dex is the template byte for byte and that
the activity descriptor is found by the binary search Android uses.
- Documentation corrected against the tree: the `llvm` and `wasm` backends are no longer
described as refusing most programs. Both lower every program in `examples/` (18) and
`conformance/programs/` (206), trait objects by value, `Result` of a user enum, contracts,
`Vec`, references, closures and `string::to_upper`/`to_lower` included; what is still refused
is a `Vec` or fixed array of `int128`, `core::clone` of an optional holding an aggregate, a
closure that captures a shielded local, `os::exit` on the Android target, and std calls with
no lowering. `README.md`, `docs/BACKENDS.md`, `docs/STABILITY.md`, `docs/GFX.md` and
`RUU-CURRENT.md` were updated; each claim was re-checked on this tree, and figures that come
from a run with zig are marked as that recorded run rather than as a check made here.

- `os::args` and `os::env` are default-deny on every backend and need `--cap=args` / `--cap=env` (BREAKING).
- Native LLVM threads and channels, including string and bytes channels and `spawn_string`/`spawn_bytes` (same output and traps as the interpreter and js).
- Macros: an `ident` parameter is now also replaced after `.` and `::` and before `::` (field, method and path segments, also after `?.`). It is replaced even when a field or method of that name exists; rename the parameter if you meant the literal member. See docs/MACROS.md.
- Native LLVM `AtomicBool` and `mutex_try_update` (same results and traps as the interpreter and js).
- Fewer leaks: scalar-Vec locals, for-iteration, by-value params, compared string temporaries and grow buffers are freed.
- Wasm builds are stripped and compiled with `-Os`; wasm GC exists behind `RUU_WASM_GC=1` (off by default).
- Game library (`scene`, `collide`, `glmath`, `physics2d`, `particles`, `tween`, `webaudio`, `gamepad`) and the `mini_game` example.
- Negative zero is kept correctly; the borrow checker now checks Vec element borrows.
- Library modules `text` and `vecs` (compiler/stdruu), plain Ruu; `iter` gains skip_while, step_by, nth, last, position, sum_float, product, min, max. See docs/STDLIB.md.
- Library modules `fmath` (floor, ceil, trunc, round, fract, is_nan, is_finite, clamp) and `colls` (min_string, max_string, mean_float), plain Ruu, same on all four backends. See docs/STDLIB.md.
- Fixes: symlinks can no longer escape the filesystem root; the capability scan sees natives inside string interpolation holes and macro-split names; `?` runs ensures and exit frees on llvm; js index writes are bounds-checked; native `for x in v` no longer walks a live module Vec; `time::parse_iso` range check; a leading UTF-8 BOM is accepted; unknown flags and unknown backends are errors; a new statement after a block-like statement is no longer read as a binary operator; borrow checks for returned references, tuple references and branch moves.
- A `net::` call has a 10 second total deadline on the interpreter, js and llvm, not just an idle timeout: a server that sends a byte now and then can no longer hold a call open past `net::timeout`.
- A module can use its own types and enums through two-segment paths (`S::make`, `E::A(3)`, `match Dir::Up`) and through its own prefix; a module's own items shadow a std namespace of the same name.
- A `pub` item may not expose a private type in its signature, and a trait method needs the trait to be visible where it is called (E0404).
- Or-patterns that bind names (`A(x) | B(x)`) work on the interpreter and all backends; a constant that depends on itself is a located runtime trap.
- A read inside a string interpolation hole or a struct literal field is now seen by the copy-elision pass, so a moved value can no longer print its later value.
- `<<` discards the bits shifted out like C (`int8` 127 `<<` 1 is -2); only a shift count at or past the width of the type traps.
- `export fn` is refused by the js backend (any target) instead of building a function nothing calls; it builds with `--backend=wasm`.
- MIT license, copyright notices in first-party source files.
- Member visibility is enforced across modules (BREAKING): a struct field, a method and an associated function of an imported type need `pub` to be used from another module (E0404). A method in a trait impl follows its trait, so it needs no `pub`, and direct, generic-bound and `dyn` calls agree. The library modules `collide`, `gamepad`, `gl`, `gl2d`, `gl3d`, `glmath`, `iter`, `js`, `particles`, `physics2d`, `scene`, `tween`, `ui`, `web`, `webaudio` and the `gfx` and `gfx_fb` examples mark the fields they expose as `pub`.
- A recursive enum such as a cons list is built and walked in linear time on all four backends (was quadratic): a local read for the last time is moved instead of deep-copied.

## Wasm size - 2026-11-30

- `wasm` builds compile `program.ll` and the C runtime with `-Os`: a game-sized module is 24% smaller than at `-O1` (131,468 to 99,816 bytes, hello world 24,067 to 24,018), and the wasm conformance column and the four-way game suites are identical at either level.
- `wasm` builds strip debug information and the function name section by default: they were 92% of a game-sized module (1.57 MB of 1.71 MB) and 98% of hello world. `--mode=debug` keeps them, and code and data are the same either way. The `mini_game` page drops from 2,377,263 to 275,031 bytes and its module from 1,708,142 to 131,468. `tests/wasm_strip.test.js` checks the sections, the sizes, and that a stripped build, an unstripped build and the interpreter agree byte for byte, including a located bounds trap. See docs/BACKENDS.md.

## Game library - 2026-11-30

- `scene` (compiler/stdruu/scene.ruu): 2D scene graph in plain Ruu. See docs/GAME_SCENE.md.
- `collide` (compiler/stdruu/collide.ruu): 2D overlap, hit, segment, sweep and broad-phase tests in plain Ruu. See docs/GAME_COLLIDE.md.
- `glmath` (compiler/stdruu/glmath.ruu): `sqrt`, `floor`, `sin`, `cos`, `atan`, `atan2` no longer trap on NaN or infinity; `atan2` follows IEEE for infinities and signed zeros; `sin` and `cos` stay within [-1, 1] and give NaN above 1e9. `abs` and `floor` keep the IEEE sign of zero.
- `physics2d` (compiler/stdruu/physics2d.ruu): 2D circles and boxes with gravity, impulses and restitution, on `collide`. Refuses masses outside [1e-300, 1e300] (a tiny mass made contacts NaN). See docs/GAME_PHYSICS2D.md.
- `particles` (compiler/stdruu/particles.ruu): seeds alias (documented); deterministic 2D particle system with a fixed capacity. See docs/GAME_PARTICLES.md.
- `tween` (compiler/stdruu/tween.ruu): easings and delayed value tweens, no closures. Delay and duration are capped at 1e300 and endpoints are exact. See docs/GAME_TWEEN.md.
- Example game (examples/game/mini_game.ruu, mini_core.ruu, mini_game_headless.ruu): all the game libraries in one small game, with a headless run and a node test with a fake canvas. See docs/GAME_MINI.md.
- `webaudio` and `gamepad` (compiler/stdruu/webaudio.ruu, gamepad.ruu): browser-only sound and controller input on top of `js`, tested against stubs. See docs/GAME_WEBHOST.md.

## Initial build - 2026-11-28

First build. It is a working compiler for a documented subset of the
language, not a finished language. This entry lists both sides plainly.

### What works

- **Front end**: lexer, parser and AST; a type checker with inference, no implicit
  conversions, decimal and money rules, secret rules, exhaustive `match`, contracts and
  invariants; an ownership and borrow pass (moves, double moves, borrow conflicts,
  returned references) reporting `E07xx` diagnostics.
- **Language**: functions, `let`/`var`, integers up to 128 bits, floats, `bool`,
  `string`, decimals and money, structs, enums, tuples, arrays, `Vec<T>`, `match`,
  `if` as an expression, `while`, `loop`, `for` over a range, `break`, `continue`,
  generics (functions, structs, enums, `impl<T>`, bounds, monomorphization), traits
  with default methods, generic methods, `&dyn` trait objects, closures, `?` and `?.`,
  `atomic`, `shield`, `unsafe`.
- **IR and optimizer**: lowering to a typed IR, constant folding, constant propagation,
  dead code elimination and branch folding. `ruu run` executes the optimized IR, so the
  optimizer is on the path of every program.
- **Backends**:
  - `interpreted` - every construct the checker accepts. This is the semantic reference.
  - `js` - ahead-of-time JavaScript, `program.mjs` plus `ruu-runtime.mjs`, runs on plain
    `node` with Ruu not installed. It needs node 20 or newer and only the modules that ship
    with node: `node:crypto`, `node:fs` and `node:path`. It accepts the widest subset of the
    three compiled targets, including trait objects by value and by reference, closures,
    `?`, contracts, `unsafe`/`atomic`, and the `core`, `crypto`, `string::`, `collections::`,
    `math::`, `binary::`, `json::`, `io::`, `fs::`, `time::` and `testing::` natives. It
    confines `fs::` to the directory of the source program exactly as `ruu run` does. Where
    it cannot compile something exactly it refuses it with a located `E-BACKEND` error rather
    than approximating it; a match guard that reads the names its own pattern bound now
    compiles (it used to be the one refusal). Closures and their captures compile.
  - `llvm` - textual LLVM IR, an object file and a native executable for this machine,
    assembled and linked by the `clang` inside a zig distribution (`zig cc`). Integers up to
    64 bits with checked arithmetic, `float32` and `float64`, `bool`, `string`, structs by
    value, enums with payloads, `match`, tuples, fixed arrays, exact decimals and money,
    control flow, functions and recursion. `--target` also builds for android, windows,
    aarch64 and armv7; the Windows and Android artifacts have not been run.
  - `wasm` - the same lowering and the same subset, assembled by `zig cc -target
    wasm32-wasi` into a WebAssembly module plus a small harness that runs it on `node:wasi`.
    Stdout, stderr and the exit code pass through unchanged.
- **CLI**: `check`, `run`, `test`, `build`, `add`, `backends`, `fmt`, `audit`, `clean`, and
  `--version` / `-v`, which reads the version out of the installed `package.json` so the
  tarball and the binary cannot disagree. `ruu build` on a file with no `fn main()` reports
  `error[E-MAIN]` instead of writing an artifact that dies at run time. Build-only flags are
  refused everywhere else instead of ignored: `ruu run` with `--backend`, `--target` or
  `--jni-class` exits 2 and says the flag applies to build only, so a run can never be mistaken
  for a backend check.
- **Standard library**: `core`, `collections`, `math`, `string`, `io`, `fs`, `time`,
  `json`, `binary`, `testing` and `crypto`, callable from Ruu source.
  `fs::` is confined to the directory of the program being run unless `--fs-root` or
  `--fs-open` says otherwise.
- **Modules and imports**: `import lib.util;` resolves `lib/util.ruu` or
  `lib/util/mod.ruu`.
- **Packages**: a `ruu.json` manifest (name, version, entry, dependencies), `ruu add` for
  local path, git and registry sources, vendoring into `deps/`, and `ruu.lock` with a
  tree integrity hash per package. Versions are exact; ranges are refused rather than
  nearest-matched, and two versions of one package are an error that names both
  requirements. See docs/PACKAGES.md.
- **Cryptography**: SHA-2, SHA-3, BLAKE2b, HMAC, HKDF, Argon2id, ChaCha20-Poly1305,
  AES-256-GCM, Ed25519 and `seal`, with known-answer and differential tests.
- **Examples**: programs in `examples/`, each runnable with `ruu run`.
- **Docs**: `docs/REFERENCE.md`, the reference for what this tree implements. Every
  program in it was run with `ruu run`, and `tests/reference.test.js` re-runs each one
  through the interpreter and the `js` backend on every test run.
- **Tests**: the full suite, run with `npm test`. It needs a zig toolchain on the `PATH`
  for the native-execution tests; see the packaging notes below.

### Language decisions

- **Optional chains.** `a?.b.c` is `a?.b?.c`: a plain `.field` or `.method(args)` after `?.`
  continues the chain, the receiver is evaluated once, and `none` skips the rest, arguments
  included. A parenthesis ends the chain. A `?.` through an optional field gives `?T`, not `??T`.
- **`??`** is lazy (the fallback runs only on `none`), needs an optional on the left, and
  has the payload type. It groups to the left.
- **Scalar math** is fail-fast. `sqrt_float`, `abs_float` and `pow_float` return a plain
  `float64` and trap at the call site on a domain or range error. `abs_int` and `pow_int` can
  carry the failure and return a `Result` with `std::overflow`.

### Fixed

- The time natives `format_iso`, `format_date`, `format_time`, `format_month_name`, `weekday`,
  `diff_millis`, `days_between` and `is_leap_year` returned an Err Result into a string, int64
  or bool slot when the instant was outside 0000..9999: the interpreter printed
  `[object Object]` and js printed `Result::Err(...)`. Both now trap with a located `[std]`
  error carrying `time::out_of_range`.
- `match` on a reference to an enum reads through the reference, so `match &e { A(x) => ... }`
  binds `x` by reference to the payload instead of asking for a dereference first.
- `string::replace`, `replace_all`, `pad_left` and `pad_right` had the same defect with an empty
  pattern or a pad fill that is not one code point. Both backends now trap with a located `[std]`
  error carrying `std::bad_arg`.
- A sweep of every std function with a plain return type found the same defect in
  `math::decimal_mul`, `string::format_int`, `json::float`, `json::obj`, `json::get`, `json::at`,
  `binary::repeat` and `binary::zero`: an Err Result went into a decimal, string, JsonValue,
  optional or bytes slot (the interpreter printed `[object Object]`, js printed
  `Result::Err(...)`, and `core::is_none` of a failed `json::get` answered false). They now trap
  with a located `[std]` error. The interpreter and js keep one list of all 136 plain-returning
  functions, and `tests/std_plain_return.test.js` fails if it drifts from `std/signatures.js`.
- `ruu run`, `check`, `test` and `audit` silently ignored `--out=<dir>` and `-o <dir>`: nothing
  was written and nothing was said. They now stop with exit code 2 and a message that `--out`
  applies to `ruu build` only, the same way the other build-only flags are refused.

### What does not work

- **`async`/`await`**: parsed, and the checker reports `E0900` rather than guessing.
- **The `llvm` and `wasm` backends cover a small subset**: no `int128`, `Vec`, references,
  closures, methods and `impl` blocks, `?` and optional types, trait objects, contracts,
  `unsafe`/`atomic` blocks, crypto natives, or standard-library calls the backend has not
  wired (`math::sqrt_float` is one). They refuse those with a located diagnostic; they do
  not approximate them. Their runtime leaks concatenated strings, the wasm module runs
  behind node's experimental WASI notice, and the Windows `.exe` and Android `.so` that
  `--target` can produce have not been run. The native binaries carry no hardening flags:
  no stack protector, no RELRO, no explicit PIE, no stripping.
- **Constant-time cryptography**: the primitives in `crypto/` are reference
  implementations, not hardened ones. `docs/CRYPTO.md` states exactly what they promise.
- **Language server, `ruu new`/`ruu init`**: not implemented.
- **Version ranges in the package manager**: versions are exact, and `^1.0.0` is refused
  rather than nearest-matched. There is no `ruu update` and no separate `ruu install`.
- **Full taint analysis and capability types**: `proof` and `verified` can be declared,
  passed and returned, and nothing more.
- **Generic traits, where-clauses, associated types, const generics**: not implemented.

### Packaging notes

- Ruu is distributed from GitHub releases, not the npm registry: `package.json` is
  `private`, so `npm publish` refuses to run, and the `Release` workflow attaches
  `ruu-lang-<version>.tgz` and its sha256 to a tagged release. `docs/RELEASING.md` is the
  process.
- The Unicode case-table test compares against the engine only when the engine's Unicode version equals the one recorded in the table header, and is skipped with a message otherwise (node 20 has an older Unicode than the tables). `engines` stays `>=20`: only the test depends on the engine's Unicode version, not the runtime.

- The `llvm` and `wasm` backends need a zig toolchain at build time. `ruu backends` and
  `ruu build` report honestly when none is found. Without zig the tests that execute native
  and WebAssembly artifacts cannot run, so `npm test` is red for a missing toolchain rather
  than for a regression. With zig 0.17.1 the whole suite passes. `npm test` therefore wants
  zig on the `PATH` for a clean run.
- `conformance/run.js` runs every conformance program and every example on each backend and
  exits 1 on any mismatch. `npm run conformance` runs it; CI runs it after the tests.
- There is no `repository` field yet: the source is not hosted anywhere public, and a
  made-up URL is worse than none. Add one when it is, and npm will link to it.
