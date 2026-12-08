# Wide Arabic subset: evidence asset, not the app font

`amiri_subset_wide.ttf` is the shipped Arabic subset widened to cover four whole ranges:
U+0600-06FF, U+0750-077F, U+08A0-08FF and U+1EE00-1EFFF, on top of the shipped ranges.

It is **not** swapped into the four `font_data.ruu` modules, and the shipped font stays where it is.
The cost table below is why. What this asset buys is proof that the pipeline carries those ranges,
plus a font to judge the day someone actually needs Extended-A or Quranic marks.

## Provenance

| | |
|---|---|
| generator | `tools/gen_arabic_tables.py`, same code as the shipped font |
| fontTools | 4.65.0 (pinned in the generator; the version CI installs) |
| source | Amiri 1.002 Regular, sha256 `ab391c4147d054c48976e98322ad0eefe1427aa0e0502a12a4c75d80a70cfcd7` |
| asset | `amiri_subset_wide.ttf`, 414,336 B, sha256 `33df3455e8d1a3b75709715956b8a4d2c2079d0afe35a07e34faf589a9d76d88` |
| size | 5,681 glyphs, 1,493 cmap entries |
| wide audit | 43,274 HarfBuzz pairs checked, all match; 0 anchor gaps |

The source font is the variable that matters. The shipped ranges built from Amiri **1.001** give
319,616 B where the committed font is 319,412 B: same 4,324 glyphs, same 1,287-entry cmap, and the
whole +204 B sits in GPOS, which is the source font's own GPOS. From Amiri 1.002 the shipped ranges
reproduce the committed font byte for byte. The generator now asserts both halves of that
(fontTools version, source sha256) before it writes anything.

This asset was NOT reproducible from the committed generator until Dec 8 2026: `full_unicodes()`
added only U+0600-06FF and U+0750-077F, so a `--font-full` rebuild of that code silently dropped
the 181 Extended-A and Arabic Math code points this file exists to prove, while the asset on disk
carried them. `full_unicodes()` now names all four ranges, and the asset below is a rebuild from it,
so the table above is a description of what the code does rather than of a one-off invocation.

## Coverage

Assigned codepoints per range, counted with `unicodedata`, and what each font carries:

| range | assigned | shipped | wide | added |
|---|---|---|---|---|
| Arabic U+0600-06FF | 255 | 230 | 254 | +24 |
| Arabic Supplement U+0750-077F | 48 | 48 | 48 | 0 |
| Arabic Extended-A U+08A0-08FF | 84 | 0 | 37 | +37 |
| Arabic Math U+1EE00-1EFFF | 143 | 0 | 143 | +143 |

Extended-A stops at 37 of 84 because the family stops there: the other 47 codepoints are absent from
the full Amiri 1.002 face, so no subset of it can carry them. That is a limit of the font, not of the
build, and `tools/arabic_wide_audit.py` fails if the subset ever drops one the full face has.

## Parity

The wide font holds positions exactly as the shipped font does: **0 of 1,821** judged positions
differ from HarfBuzz at 12, 16, 24 and 64 px.

| px | judged | differ | worst |
|---|---|---|---|
| 12 | 1821 | 0 | 0.0152 px (string 28 pos 21) |
| 16 | 1821 | 0 | 0.0108 px (string 9 pos 28) |
| 24 | 1821 | 0 | 0.0127 px (string 9 pos 30) |
| 64 | 1821 | 0 | 0.0141 px (string 38 pos 0) |

Widening the subset moved no position. Coverage and shaping are separable: the same 1,821 positions,
the same worst error, with 1,362 more glyphs in the font.

`hb_reference_64px.txt` beside the asset is the reference regenerated against the wide font's own
glyph ids (722 of 726 lines change, because the ids move; the corpus and the corpus sha256 do not).
It is kept as evidence. Measuring parity again means temporarily placing this font at
`examples/kit-demo-ar/amiri_subset.ttf`, because `posdump.ruu` reads the font the tree ships, then
restoring the shipped font. `tools/arabic_hb_px.py` drives that judge.

## Cost of shipping it

| | shipped | wide | delta |
|---|---|---|---|
| the `.ttf` in the tree | 319,412 B | 414,336 B | +94,924 B |
| one `font_data.ruu` | 426,822 B | 553,638 B | +126,816 B |
| base64 payload inside it | 425,884 B | 552,448 B | +126,564 B |
| APK, per copy linked in | | | +126,564 B (~124 KiB) |

`font_data.ruu` exists five times in the tree (examples/kit-demo-ar, examples/kit-demo,
examples/demo/kitweb, examples/android-arabic, engine/gpu/android), so a swap would cost the repo
5 x 126,816 + 94,924 = +729,004 B. The loader decodes base64 at runtime from string literals, so the
APK carries the base64 text: about +124 KiB per app. For Extended-A numbering and Quranic marks,
when standard Arabic, Persian and Urdu are already inside the shipped subset, that is not a cost to
put on every app.

The APK figure is the payload delta the compiler emits, not a measured artifact delta: this sandbox
has no Android toolchain to build one.

## Regenerating

```
RUU_AMIRI_FULL=/path/to/Amiri-1.002/Amiri-Regular.ttf python3 tools/arabic_wide_audit.py
```

Regeneration must run against the tree's own `examples/kit-demo-ar`: the build harvests its probe
corpus from `inktest.ruu` and `corpus_data.ruu` in the output directory and refuses (before writing
anything) if they are not there.
