# What an oracle in this tree can and cannot catch

A backend is only as trustworthy as the thing it is compared against. This page records what each
comparison available here actually catches, what it cannot, and where the hand-written expectations
now stand. It exists because one class of defect - a construct lowered by a key that the front end
computes - is invisible to the comparison the tree leans on most.

## The four surfaces do not share a default

For a construct whose lowering is chosen by a key computed in `compiler/ir/lower.js`, a value the key
does not name is handled four different ways:

| surface | what it does with an unnamed kind | where |
| --- | --- | --- |
| the lowering | classifies it as the remaining kind (`'vec'`) | `compiler/ir/lower.js:188-198` |
| `llvm` / `wasm` | no branch matches, so it falls through into the vec path | `compiler/backend/llvm.js:10116-10220` |
| `js` | refuses, with a located `E-BACKEND` | `compiler/backend/js.js:730` |
| the interpreter | does not consult the key at all; it dispatches on the value, and a value that is neither a `Vec` nor an array is read as a range | `compiler/interpreter/interpreter.js:490-502` |

That is why the same missing case can produce three symptoms - a crash, a refusal, and a wrong number -
and it is why "the backends agree with the interpreter" is not the same statement as "the program is
right".

## What each comparison catches

| comparison | catches | cannot catch |
| --- | --- | --- |
| backend vs interpreter (`conformance/run.js`) | any disagreement between surfaces, including every case above where the defaults differ | a mis-classification the interpreter's own default agrees with; a wrong IR node produced by the shared front end, because every surface then reads the same wrong node |
| `llvm` vs `wasm` | nothing about lowering: they are one generator (`wasm.js` calls `llvm.js`'s `Generator` and retargets the same `program.ll`), so a comparison measures pointer width and WASI | anything a program could get wrong on both |
| interpreter vs `<program>.expected` | a shared mis-classification, and any drift in the reference itself - this is the only comparison that does not trust the lowering | nothing about output nobody wrote an expectation for; nothing about a trap's message, which is not compared |
| property programs (round-trip, determinism, tamper) | an implementation that is wrong in a way a copied value would hide (crypto is the case) | a wrong answer that still satisfies the property |

## Where the hand-written expectations stand

Programs with an expectation that came from reading the language, not from running it: the iteration
and element-kind family (211, 212, 235, 236, 241, 242), value printing (204, 208, 210, 231, 232, 233,
253, 261), arithmetic and its extremes (215, 219, 260), enums and matching (213, 214, 234), ownership
semantics (237, 238, 239, 240), collections (243, 244, 245, 246, 247, 249), binary (250, 251, 252),
fs/io/time (254, 255, 256, 257, 258, 259), and the crypto properties (262, 264).

They guard this: a change that alters any of those outputs, without a matching change to
`docs/PRINTING.md`, `docs/STDLIB-SEMANTICS.md` or `docs/ERROR-CODES.md`, fails the oracle. That is the
statement the pages exist to make possible - the expectation is derived from the document, so a
disagreement is either the document or the code, and both are answerable.

What they do not guard: a trap's message and position (the mechanism compares stdout, and a trap's
stdout is one line or empty), a digest (it can only come from the implementation, so pinning it tests
that the implementation equals itself), and anything whose output is a platform answer (`os::platform`,
`os::cwd` on wasm), which is asserted in `tests/backend_platform_differences.test.js` instead.

## The record of writing them down

Five expectations failed their first check. Three were the author's error (a signature read as a plain
value, a byte count, a `Result` assumed to be bare), two were the page being wrong (the sign of
`days_between`, and the fixed-form float rule having a magnitude limit at 1e21), and none were the
implementation. That tally is the argument for writing the pages first: the failures landed on the
document and on the reading, which is where they are cheap, rather than on a program that shipped.
