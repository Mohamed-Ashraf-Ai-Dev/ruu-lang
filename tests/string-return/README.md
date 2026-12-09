# A string a call returns belongs to the caller, when the callee built it

**The identity case is the trap, and it is the first thing here.** `fn keep(v: string) -> string {
return v; }` hands the caller back the caller's own buffer. A rule that says "a call's string result
is owned, so free it" frees that buffer twice or under the caller, and two programs in this tree are
wrong answers rather than leaks when it does:

    let t: string = make(); keep(t);        // frees t under itself
    let x: string = keep(make()); print(x); // prints freed bytes

Both are tests in `tests/string_return_owner.test.js` (`keep_then_read`, `keep_of_a_call`), on interp,
js, llvm and wasm, with `MALLOC_CHECK_=3 MALLOC_PERTURB_=165` on llvm. Do not turn this into a blanket
rule about calls.

## The proof: per function, and conservative

`freshStringReturn` in `compiler/backend/llvm.js` clears a function only when **every** return in its
body hands out a block the callee built:

- a concatenation, an interpolation, or `to_string(...)` - each allocates a block here;
- a local this body declared with a value that qualifies, whose every other mention is a
  concatenation operand, an append back into itself, or the return itself - the append cell's buffer
  is built here, and the cell's release is skipped on the return edge for exactly this reason;
- a call to a function this same proof clears (recursively, depth 6).

Everything else answers no: a parameter, a field, a string literal (freeing one is a free of
read-only data), a local that came from any of those, a body with one arm that builds and one that
returns a parameter, and a call cycle - a function already being proved answers no, so a cycle
terminates as "not cleared" instead of looping or assuming the best. `mixed_arm` and `cycle` in the
test file pin both refusals: each leaks 1.00 block / 2.00 B per iteration, which is the callee's own
`to_string`, and that is the price of never freeing a borrowed pointer.

A callee the proof does not clear is handed on unmarked, and the caller does not free its result.
That is a leak, which is the safe direction.

## The consumers that free a fresh value

Already there before this change: a concatenation operand, `print`, `len`, and a `let` whose only uses
are plain reads (the scope-end free). Added here, because a returned string now arrives marked:

- **a discarded statement** - `make();` releases what it produced;
- **an append suffix** - `ruu_rt_append_local` copies the suffix into the cell's buffer, so a suffix
  this expression built is dead after the call. This is also the `s = s + to_string(n)` shape, which
  leaked 3 B per append before it.

Still leaking, deliberately, each for its own reason:

- **a fresh argument to a user function** - `keep(make())`. This one is released now: the passthrough
  rule (`passthroughParam` in `compiler/backend/llvm.js`) proves the callee returns the parameter
  unchanged and stores the pointer nowhere, so the block the caller built comes back to it and is
  freed. It moved from 1.00 / 32.00 to 0.00 / 0.00 because the fix landed, not because the fixture
  changed. The shapes that must not free - a local passed through, a global store, a captured
  parameter, a mixed arm and a call cycle - are pinned in `tests/string_passthrough.test.js`.
- **a struct field store** - `b.s = make()`. This one is released now too: 2.00 blocks / 48.00 B
  (32 B for the returned buffer, 16 B for the struct block, which stopped being freed once a field
  was assigned at all) moved to 0.00 / 0.00. One predicate decides both halves of that rule
  (`assignedOwnedStringField` in `compiler/backend/llvm.js`): the field is written exactly once, at
  the top level of the block, with a value the block built, and never read in a way that can hand
  the pointer out - and that same answer is what puts the field in the exit-free list, so the veto
  and the free cannot disagree. The shapes it refuses keep their leak on purpose and are measured,
  with the reason beside each number, in `tests/struct_field_store.test.js`: written twice, read out
  through a let, assigned a borrowed value, assigned a fresh Vec, and carried out of the block.

## Measured

Host, llvm backend, live-block counter (`tools/leak/mtrack_live.c`), 2,000 vs 4,000 iterations, callee
`var s = to_string(12); s = s + "x"; return s;` so its returned block is 32 B:

| shape | before | after |
| --- | --- | --- |
| `make();` | 1.00 / 32.00 | 0.00 / 0.00 |
| `let t: string = make();` out of scope | 1.00 / 32.00 | 0.00 / 0.00 |
| `acc = acc + (len(make()) as int64);` | 1.00 / 32.00 | 0.00 / 0.00 |
| `s = s + make();` | 1.00 / 32.00 | 0.00 / 0.00 |
| `let t: string = make() + "y";` | 1.00 / 32.00 | 0.00 / 0.00 |
| `s = s + to_string(34);` | 1.00 / 3.00 | 0.00 / 0.00 |
| `keep(make());` | 1.00 / 32.00 | 0.00 / 0.00 |
| `b.s = make();` | 2.00 / 48.00 | 2.00 / 48.00 |
| `pick(1, "abc")`, mixed arms | 1.00 / 2.00 | 1.00 / 2.00 |
| `a(2)` through a two-function cycle | 1.00 / 2.00 | 1.00 / 2.00 |

Negative control: with the proof, the marking and the two consumer frees reverted, the row test goes
red on the first row - "discarded: blocks per iteration 1 want 0" - and the four crash programs stay
green, which is the point: without the marking nothing frees, so nothing dangles.
