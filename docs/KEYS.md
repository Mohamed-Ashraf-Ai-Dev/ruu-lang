# Every memo key built from more than one part, and the property it must hold

The dispatcher census (`docs/DISPATCHERS.md`) exists because a `switch` that silently grows a new
case is where an unhandled kind hides. This is the same hazard in a different shape. A key function
is not asked "which case do I handle" but "can two different inputs produce one output", and when
the answer is yes the symptom is not a missing feature - it is one thing's cached answer being
handed to another thing. That is what happened with the vtable key: `vt_${struct}::${trait}`
spelled `impl C for A::B` and `impl B::C for A` the same way, and the second dynamic call ran the
first pair's method on llvm and wasm.

So the rule is not "every function is registered", which would be noise. It is: **a function used
as a memo key, or that builds an identifier from parts, is registered with the property it must
hold - injective over its inputs - and how that property is known.** `tests/key_injectivity.test.js`
holds this list to the source: it scans every `helperMemo.set` and `_nonRetainCache.set` site, maps
each to the function that owns it, and fails when a site's function is not registered here.

Two kinds of evidence, and the register keeps them apart rather than rounding both up to a tick:

- **tested** - the test drives two distinguishable inputs through the real function and compares
  the keys. A row that says tested and cannot fail is not evidence, so each probe is a pair that
  would collide under the naive spelling.
- **argued** - no colliding input could be built, and the argument for why is written in the row.
  This is weaker than tested and says so. If a spelling ever appears that breaks the argument, the
  row moves to tested with that spelling as its probe, or the function gets length-prefixed.

| # | function | what it keys | property | evidence | why |
| --- | --- | --- | --- | --- | --- |
| 1 | `compiler/backend/llvm.js` `typeKey` | the key a type is memoized under: the `tos_slot_*`, clone, equality and invariant helper names | injective over the type | tested | A kind with no case fell to a default and shared another kind's key - `opt` and `ref` had no case at all, so a `?T` and a `&T` produced the same helper name. It now refuses an unhandled kind instead of aliasing one, and the probe drives `?int64` against a primitive literally named `?int64`. |
| 2 | `compiler/backend/llvm.js` `keyFromParts` (through `nameKey`, used by `vtableGlobal` and `defaultMethodFn`) | the key a (struct, trait[, method]) triple is memoized under, and the name its vtable global is mangled from | injective over the parts | tested | Two different pairs spelled one key: struct "A::B" with trait "C" and struct "A" with trait "B::C" both keyed `vt_A::B::C`, so the second pair got the first pair's vtable and its dynamic call ran the wrong method. Each part is written `<length>:<part>`, so a part containing the separator cannot be read as two parts. |
| 3 | `compiler/backend/llvm.js` `nonRetainingFieldBorrow`, `borrowClearedForField`, `escapeSummary` | the key the non-retaining-parameter proof is memoized under | injective by argument, not by test | argued | Every component is either an identifier (no `:`) or a `::`-joined qualified name, and the separator is a single `:`, so no two component tuples produce the same string unless a component can contain a bare colon - and nothing in the language produces one. A function name ending in `:f`, or a field named `0`, would break this; neither can be written. |
| 4 | `compiler/backend/llvm.js` `helper` | the name a generated helper is memoized and emitted under, supplied by the caller as one part | injective when the caller's name is; the callers that build a name from a type go through `typeKey` | argued | The key is the caller's string, so this function cannot lose information it never received. Its two multi-part callers build the name with `typeKey` (row 1), which is where the injectivity is proved. |
| 5 | `compiler/backend/llvm.js` `vtableGlobal`, `defaultMethodFn` | the memo entry for a vtable or a default method body | injective over the parts, via `keyFromParts` (row 2) | tested | Both build the key with `nameKey`, and the vtable's global name is mangled from the same key, so the symbol is as unique as the memo entry. The probe in row 2 is the pair that failed. |

## What this register does not cover

Keys that are one part - a plain function name, a struct name on its own - cannot collide with
anything but an identical input, so they are not rows here. The scan in the test lists every
`.set` site and fails when a site's function is missing from this table, so a new memo key arrives
with a row rather than after someone measures it in production.
