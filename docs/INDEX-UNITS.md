# Indices, and which unit each one counts

A byte offset and a code-point index are both `uint64`. Nothing in the type, the name or the signature
tells them apart, so a program - or a module - can pass one where the other is meant and get a wrong
answer with no error. That is not hypothetical: on 17 Dec two defects in the shipped tree were exactly
this, and each was one sentence.

- `regex::text_of` sliced a match span with `string::slice`. Spans are BYTE offsets, `string::slice`
  counts CODE POINTS, so on ASCII they agreed and every test passed; on a match after non-ASCII text
  the group came back `""` - indistinguishable from a group that did not participate.
- `docs/STDLIB.md` said `unicode::boundaries` gives "the byte offset where each cluster starts". It
  gives code-point indices. A program that trusted the sentence would slice bytes and get the wrong
  text.

The rule this file exists to enforce: **every function that takes or returns a position states its
unit where a reader will see it, and the two families are named so a composition between them is
visible at the call site.**

## The families, verified against the implementation

| Family | Unit | Functions | Where the unit is stated |
|---|---|---|---|
| `string::` | code points | `slice`, `char_len`, `split` (indices in the module's own terms), and everything built on them | `std/string.js` header, first paragraph |
| `unicode::` | code points | `boundaries`, `grapheme_at`, `slice_graphemes`, `code_points` | `compiler/stdruu/unicode.ruu` comment above `boundaries`, and `docs/STDLIB.md` |
| `casefold::` | code points | `find_ignore_case` (an index into the folded text is one into the original, because simple folding is one code point to one) | `compiler/stdruu/casefold.ruu` header |
| `regex::` | bytes | `Match.start` / `Match.end`, `rx::match(h, text, from)`, `regex::text_of`, `replace_all`, `find_all` | `compiler/stdruu/regex.ruu` header, and the sentence that says which slice to use |
| `binary::` | bytes | `len`, `get`, `slice`, and the fixed-width integer readers | `std/binary.js` header |
| `binio::` | bytes | `u16_le_at`, `u32_le_at`, `u64_le_at`, `varint_at` | `compiler/stdruu/binio.ruu` header ("index arithmetic over `binary::get`") |
| `fs::read_range` | bytes | `offset` and `len` are a byte window | `docs/STDLIB.md`, and `std/filesystem.js` |
| `img::` | pixels | `px(x, y)`, `blit_rect(x, y, w, h)` | `std/image.js` header |
| `iter::position` | element index | the position within the iteration, not a text offset | `compiler/stdruu/iter.ruu` |
| `gsub::find_table` | bytes | an offset into the font's byte buffer | `compiler/stdruu/gsub.ruu` |

Not yet classified, and named here so the gap is visible rather than assumed: the `text::` font and
shaping accessors (their indices are glyph and cluster indices, which is a third family), `json::`
paths, `collections`/`vec` element indices (an element index, not a byte or a code point), and the
`mz`/`sql` row-and-column accessors.

## Where the two families meet

| From | To | Verdict |
|---|---|---|
| a `regex::Match` (bytes) | `string::slice` (code points) | **silently wrong.** Use `regex::text_of`, or `binary::slice` over `binary::from_utf8(text)` |
| `unicode::boundaries` (code points) | `binary::slice` (bytes) | **silently wrong.** The boundary is a `string::slice` index; for bytes, convert through `binary::from_utf8` and count |
| `casefold::find_ignore_case` (code points) | `string::slice` | correct: both count code points |
| a `binio` offset (bytes) | `binary::slice` | correct: both count bytes |
| `fs::read_range` (bytes) | `binary::slice` on the returned buffer | correct: the result is already a byte window |

The two wrong rows are wrong in the same way, and neither is a type error, which is why both survived
a full test suite: every test in the tree sliced ASCII, and ASCII is the one input where the two units
are the same number.

## How this file is kept

- Every row is read from the implementation and the header, not copied from prose. Both defects above
  were found because the prose and the code disagreed and the code was checked; a list copied from the
  prose would have recorded the wrong unit twice.
- A new function that takes or returns a position adds its row in the same commit, or is listed under
  "not yet classified" with the family it belongs to.
- The fixtures that pin these rows are `tests/regex/unicode_slice.ruu` with
  `tests/regex_unicode_slice.test.js` (a span after non-ASCII text, asserted line by line on llvm and
  wasm), and `tests/units/index_units.ruu` with `tests/index_units.test.js` - one asserting example per
  family whose expected value is true under ONE unit and false under the other, asserted on llvm, the
  interpreter and the js backend.
- `string::slice` is NOT being renamed: code points are the sensible default for a text API and the
  rename would break every caller. What it gets instead is the unit in the first sentence of its doc
  and the asserting example above. New functions that take or return a position carry the unit in the
  name when the module does not already imply it (`binary::slice` does; a new text function would say
  `code_points` or `bytes`).
