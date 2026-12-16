# The minimal rotate fixture

The smallest reproducible codegen fixture this project has. One loop, no `Vec`, no allocation, no
print inside it: the rotate's per-pixel arithmetic and an accumulator, 20,000 iterations. `min.ruu`
and `min.c` are the same algorithm and both print `42307023161030`.

Measured at main `f5672ba4`:

| | instructions per iteration |
| --- | --- |
| Ruu | **82** (`ruu.s`, hot path `0xa0..0x2f2`; cold ranges `0x143-0x170`, `0x1c0-0x1e4`, `0x1f3-0x220`, `0x262-0x28a`, `0x2a4-0x2cc` excluded) |
| C (`cc -O2`) | **32** (`c.s`, `0x10a4..0x111f`) |

2.6x. The benchmark this came from runs at 19.7x wall clock, so the loop body is not what makes the
benchmark slow; the difference is in the code around it - the `Vec` load and store with their bounds
checks, the capacity word reloaded on every access, and the access pattern.

Three defects inside the 82, each provable by a count that should drop by a known amount:

1. **9 of the 82 are ten-byte `movabs` constant reloads**, re-materialised every iteration. C hoists
   all of them into registers before the loop.
2. **one is an unconditional `call ruu_rt_neg`** (relocation `R_X86_64_PLT32` at `0x123`): unary minus
   on a signed `int64` goes through the runtime instead of a single `neg`.
3. **9 multiply-family instructions against C's 5**: `% 43` and `/ 43` each get their own
   magic-constant pair instead of one strength-reduced sequence.

`ruu.s` and `c.s` are the disassembly of the two hot loops as counted, so a fix can be checked against
the same spans rather than against a fresh guess.

Regenerate: `node bin/ruu.js build min.ruu --backend=llvm --out=<dir>`, then
`objdump -d --no-show-raw-insn <dir>/program.o` (the object keeps its symbols; the release binary is
stripped). For the C side: `cc -O2 -o c min.c`.
