# What this port follows from HarfBuzz, and what it deliberately does not

One page, for whoever reads the shaping code next. Every entry is a place where this reader and
HarfBuzz could disagree; each says which side of the line it is on and how we know.

The rule for the "checked" entries: there is a fixture under `tests/arabic_hb/` whose expected
output is HarfBuzz's own answer, recorded by the generator named beside it, and a test that fails if
the behaviour is removed. A passing Amiri corpus is not evidence for anything listed here - the
corpus exercises one font.

## Checked, with a fixture

| Behaviour | Fixture | Generator |
| --- | --- | --- |
| Cursive attachment: the child carries the offset, a child's offset is relative to its parent's final offset, LookupFlag RightToLeft picks the child | `cursive_chain.ttf`, `cursive_chain_nortl.ttf` | pre-existing, `tools/arabic_cursive_chain.py` |
| MarkLigPos (type 5) and chained-context formats 1 and 2 (type 7/8) | `marklig.ttf`, `chainctx_fmt1.ttf`, `chainctx_fmt2.ttf` | `tools/make_marklig_fixture.py`, `tools/make_chainctx_fixture.py` |
| A chained record runs the lookup it names, whatever its type | `chain_markbase.ttf` | `tools/make_chain_markbase_fixture.py` |
| MarkLigPos attaches to the mark's own component when the mark came out of the ligature | `marklig_comp.ttf` | `tools/make_marklig_comp_fixture.py` |
| A component that is itself a ligature re-stamps the marks inside it, including marks after the last component | `nested_lig.ttf` | `tools/make_nested_lig_fixture.py` |
| A multiple substitution carries a glyph's ligature props to every output | `multisub_mark.ttf`, `multisub_mark3.ttf` | `tools/make_multisub_mark_fixture.py` |
| A MarkBasePos lookup's own flags do not narrow the search for the base: only marks are stepped over | `markbase_skip.ttf` | `tools/make_markbase_skip_fixture.py` |
| ContextSubst (GSUB type 5) formats 1, 2 and 3 | `contextsubst_fmt1.ttf`, `contextsubst_fmt2.ttf` | `tools/make_contextsubst_fixture.py` |

## Checked by reading the source, no fixture needed

- GSUB chained-context (type 6) formats 1, 2 and 3 are all implemented. The comment that says
  "the only format Amiri uses" belongs to ContextSubst (type 5), not to the chained type.
- GPOS contextual positioning (types 7 and 8) handles formats 1, 2 and 3.

## Not checked, and why

- **Device tables and VariationIndex deltas** in ValueRecords and anchors. Only bites at a specific
  ppem or with a variable font; neither is in use. The int16 is read, the delta is not.
- **Cluster and unsafe-to-concat tracking.** Not modelled at all. Positions are unaffected; what
  differs is whether two shaped runs may be concatenated, so anything that caches shaped runs
  across a concatenation must not assume HarfBuzz's safety answers here.
- **Feature and lookup order.** The stage list in `gsub.ruu` is fixed (ccmp, locl, isol/fina/medi/
  init, rlig, liga, rtlm, mark). HarfBuzz plans features per script with pauses and reordering.
  Amiri cannot show the difference - it has no calt lookups - so a font that relies on calt, or on
  a different relative order, may shape differently here. This is the largest known unknown.
- **Lookup flags passed to a GSUB record's named lookup.** The GPOS side now applies a record with
  the nested lookup's own flags; the substitution side has not been read against HarfBuzz yet.
- **Mark filtering sets interacting with IgnoreMarks.** Modelled (a missing MarkGlyphSetsDef means
  no filter, as in HarfBuzz), covered by `tests/arabic_marksets.test.js`, but not against a
  synthetic fixture with a set that excludes a mark HarfBuzz would keep.
