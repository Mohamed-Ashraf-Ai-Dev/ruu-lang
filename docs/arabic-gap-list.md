# Arabic: every gap that shows, ordered by what a reader notices

Status, 2 Jan: entry 1 is FIXED and proved on this branch. Entry 2 is open and shows on the platform
face. Entry 3 is a face-coverage decision with its date. Entry 4 has landed. Everything else is a
decision with its date, or evidence of absence in the appendix.

The whole list was re-measured on 2 Jan: the 26 strings it is built from, on three faces, ours against
HarfBuzz 15.0.0 / uharfbuzz 0.56.4 - 78 comparisons. 69 agree glyph for glyph and 9 do not, in three
classes: the vanishing marks of entry 2, and the ZWJ and ZWNJ placeholders under Theoretical. Both
Scheherazade divergences this list used to carry as theoretical are now measured equal and are closed
there, and so is the bare mark stack that used to be an open question.

## What this list does not cover

This list is about shaping on a face: what our shaper does with a string and a font's own tables. It
does not say which face a screen is drawn with, at what resolution, whether the bitmap path was
taken, or what a line's height is. Each of those is elsewhere:

- **which face is drawn, and whether the bitmap was taken** - `docs/AI-GUIDE.md`: the `kitdraw::draw`
  paragraph (it draws with the table the app applied - `kittext::apply` stores it and `draw_label_with`
  draws with it - and the 5x7 bitmap is only the FALLBACK, reached when no table has been applied, the
  table is the bitmap one, the chosen face did not parse, or px <= 0) and the `font::` / `gfxtext`
  section above it, where `gfxtext::loaded()` reports whether a face is loaded at all.
- **at what resolution** - `docs/RATIO-GAPS.md`, the device-pixel-ratio matrix and the gaps it
  declares.
- **leading and spacing** - the kit's, not the shaper's: a paragraph that reads crowded is the kit's
  line height rather than anything the shaper did, and it is measured with the kit's type tokens
  (`lh_title`, `lh_body`) and the kit's leading test, not here.

Naming the boundary is what keeps the rest of this list credible: every entry below is measured with a
face actually loaded, and a program that never loads one draws none of it - it draws the bitmap font,
which is a different question with a different answer.

Measured on three faces: the platform face (Noto Naskh Arabic, 307,592 B, 1,719 glyphs), the full
Amiri face the release now ships (33df3455, 414,336 B, 5,681 glyphs) and Scheherazade New
(331,504 B, 1,822 glyphs) - the last not shipped, kept because a third face is what tells a shaper gap
from a face gap. Ours against HarfBuzz 15.0.0 / uharfbuzz 0.56.4 on the same face, same size, same
features, compared in logical order (HarfBuzz's visual order reversed). A gap with no consequence on a
face anyone can load is not in the list; it is under Theoretical.

The numbers that name the subset face 7ed3a068 (319,412 B, 4,324 glyphs) are kept where they appear,
because they are the measurement that was taken, not because that face still ships.

## 1. The ayah number loses its ring and its ayah forms. Every ayah, every Quran page.

On the platform face, "۝١٢" through our shaper: `[125, 126]` - two glyphs. HarfBuzz on the same face:
`[192, 551, 552]` - the ring, then the two number forms with the offsets that put them inside it.

Two causes, both measured: U+06DD is in `BIDI_HID` (bidi.ruu lists 1757) so the ring is hidden before
it can be shaped, and each bidi run is shaped on its own, so Amiri's backtrack over the ring never
sees the digits' LTR run.

State: FIXED, PROVED AND ON THIS BRANCH. Both causes are gone: U+06DD left BIDI_HID (it is a
prepended concatenation mark, which Unicode does not make default-ignorable, and the face draws it -
gid 237, 1279 units), and the digits reach the font's chain context because the LTR run goes through
the font's own GSUB. Measured at this head: tests/arabic_ayah.test.js 3 pass / 0 fail, glyph ids
exact and positions inside 0.5 px at 64 px, on the 14 strings that now include U+0600-U+0604. On the
device, run at the head that shipped this face: the number's ink spans columns 61..94 inside the
ring's 60..95, and the control - the number drawn beside the ring, the old defect - spans 101..142
and fails the same test.

This entry is kept rather than deleted because it is the record of what the fix was for. It is no
longer an open gap.

## 2. Four Arabic marks are hidden before the font sees them. One takes the number's enclosed forms with it.

U+0605 ARABIC NUMBER MARK ABOVE, U+0890 ARABIC POUND MARK ABOVE, U+0891 ARABIC PIASTRE MARK ABOVE and
U+08E2 ARABIC DISPUTED END OF AYAH are all in `BIDI_HID` (bidi.ruu lists 1541, 2192, 2193, 2274), so
the bidi pass removes them before the font is asked for anything. None of the four is
default-ignorable: each is a mark a reader is meant to see, and two of them are the currency marks an
Arabic number carries.

Measured 2 Jan, 64 px, glyph ids in logical order:

| string | ours | HarfBuzz |
|---|---|---|
| U+0605 alone, Amiri 33df3455 | nothing | `[0]` |
| U+0605 alone, platform face | nothing | `[220]` |
| U+0605 alone, Scheherazade New | nothing | `[1531]` |
| U+0890 alone, platform face | nothing | `[216]` |
| U+0891 alone, platform face | nothing | `[213]` |
| U+08E2 alone, platform face | nothing | `[194]` |
| U+08E2 then ١٢, platform face | `[125, 126]` | `[195, 551, 552]` |
| U+0605 then ١٢, Scheherazade New | `[1429, 1432]` | `[1532, 1430, 1433]` |

The last two rows are worse than a missing mark. Glyphs 551 and 552 on the platform face are the
enclosed number forms entry 1 measured inside the ayah ring, so a number that carries U+08E2 loses the
mark *and* is drawn as plain digits instead of enclosed ones: `[125, 126]` is exactly the shape entry 1
was fixed to stop producing. On Scheherazade New the mark is a chain-context ligature with the digits
and we emit neither the ligature nor the digits the font chose.

Nothing on screen says a character was dropped, which is what puts this above entry 3: a missing
letter at least shows a box.

Why the list holds them: its own rule (tests/bidi_hidden_list.test.js) admits an entry that is either
default-ignorable or something the shipped face does not draw, and Amiri 33df3455 has no glyph for any
of the four - its cmap has no entry for U+0605, U+0890, U+0891 or U+08E2. Hiding them on that face is
right; hiding them on every face is not, and the platform face draws all four. The fix is in the
shaper and not in this list: a code point that is not default-ignorable is hidden only when the face in
hand has no glyph for it. Open, 2 Jan, compiler lane.

No program in the tree draws any of the four. A code point scan of every file finds U+0605, U+0890,
U+0891 and U+08E2 only in the compiler's own Unicode tables (`casefold_data.ruu`, `nfc_data.ruu`), and
in no example and no app - so the numbers above are host measurements and this row has no device
picture yet. It needs its own fixture, a program that actually contains U+0605 and U+08E2, before a
device run can show anything about it.

## 3. If a program bundles Amiri, 188 code points in the Arabic blocks are empty boxes.

From the shipped face's own cmap (33df3455, fontTools 4.65, `getBestCmap`): 107 code points missing in
U+0600-08FF and 81 missing in the presentation forms.

Letters and marks: U+0605; U+0870-U+089F (48, all of Arabic Extended-B); U+08A1-U+08AB; U+08AD-U+08B5;
U+08BE-U+08D0; U+08D2-U+08E3; U+08FF. That covers the African, Saraiki and Rohingya letters, the
Quranic annotation signs, the iqlab mark and the turned damma below.

Presentation forms: U+FBC2-U+FBD2 (17), U+FD40-U+FD4F (16), U+FD90-U+FD91 (2), U+FDC8-U+FDEF (40),
U+FDFE-U+FDFF (2), U+FE73 (1), U+FE75 (1), U+FEFD-U+FEFE (2). Of the 40 in U+FDC8-U+FDEF, 32 are the
noncharacters U+FDD0-U+FDEF that no face carries and no text can use, so 8 in that range are real.
These matter only to text that holds the literal presentation code point, which is rare but not zero -
a document pasted out of an old encoding carries them.

Measured: "ࢡ ࢢ" shapes to `[0, 1, 0]` - two `.notdef` boxes - on this face. The platform face renders
both.

He only meets this in text that uses those letters, which is why it sits below entry 2. When it
happens it is a box, not a wrong shape.

Correction, 2 Jan: this entry used to say 47, with the letters given as U+08A1-U+08B4 and
U+08BE-U+08C7. That was measured before the tree shipped the full face. On the face it ships now the
count from the face's cmap is 107 + 81, and the ranges are wider in both directions: U+08AC and
U+08B6-U+08BD are present, and the whole of U+0870-U+089F is absent and was not named at all.

Decision, 29 Dec: out of scope while the face the tree ships is Amiri 1.002, which does not carry
these code points. The fix, the day a program needs one of these orthographies, is a face that carries
the letters, not a change here. Re-measured today: U+08A1, U+08A2, U+08B4, U+08D3, U+08E3 and U+08FF
are all absent from its cmap, so the box is the face and not the shaper.

## 4. The release face had no Quran furniture at all. LANDED with the face.

The subset face the release carried then (7ed3a068) had none of U+06DD, U+06DE, U+06E9, U+08F0-U+08F2.
On that face "۝١٢" shaped to `[0, 96, 97]`: ring glyph 0, plain digits. The face the tree ships now is
the full one, which has all four, and so does the platform face.

This is a face fact, not a shaper fact, and it stops being a language defect the moment programs use
the platform face - which is the decision that was taken.

## Theoretical: no consequence on a face we ship

An entry here has no consequence on a face we ship, so there is nothing for a reader to notice today.
Each carries the decision that says what would bring it back as a real entry.

- **ZWJ and ZWNJ lose their placeholder.** We drop U+200D and U+200C outright; HarfBuzz keeps a
  zero-advance glyph for each (gid 1 on Amiri, 3 on the platform face) and shapes the rest
  identically. Measured 2 Jan in a word and alone, on all three faces: the letters on both sides of a
  ZWNJ keep the same glyph ids and a ZWJ still forms its joint, so nothing moves on screen and nothing
  reads differently. It becomes a real entry the day something reads glyph indices back - a caret, a
  selection rectangle or a cluster map - because then a missing glyph is a missing position.
  Decision, 2 Jan: no work. The output that a reader sees is equal.
- **Allah final heh** (nested single substitution inside ChainContextSubst format 3). CLOSED 2 Jan by
  measurement: on Scheherazade New, where it used to diverge, ours and HarfBuzz now both end الله with
  `[1569, 1573, 1575, 1669, 1576]`. On Amiri `[55, 1328, 5373, 1330]` and on the platform face
  `[8, 70, 68, 81]` are equal too. It leaves this section.
- **Shadda + kasra mark ligature** under mark filtering set 3. CLOSED 2 Jan by measurement: on
  Scheherazade New both now give `[1064, 1678]` for مِّ, and both give `[308, 1674]` for بَّ. The bare
  mark stack matches on all three faces: `[85, 97, 96]` on Amiri, `[72, 378]` on the platform face.
  This was carried as an open question; it is not one.
- **calt kashida.** Could not reproduce on any face. Kashida strings match HarfBuzz glyph for glyph on
  every face we ship.
  Decision, 29 Dec: closed as a finding, not kept as an open question. Nothing asserts it and it does
  not reproduce, so it is not work; if anyone reproduces it, it comes back as a new entry with the
  string, the face and HarfBuzz's glyphs.
- **ContextSubst formats 1 and 2** are absent from main. `fix/gpos-records` has them.
  Decision, 29 Dec: no gap until measured. It leaves this section when that branch lands and is
  measured against HarfBuzz on the face it ships with, or when the branch is dropped.

## Appendix: evidence of absence

Measurements that closed a question, kept so nobody re-derives them. Nothing here commits to work; if
one turns red it comes back as an entry above with its string and its face.

### 26 strings, three faces, 78 comparisons, 2 Jan.

Ours against HarfBuzz, glyph ids in logical order. 69 of the 78 agree exactly. The 9 that do not are
three classes, each one string per face:

| string | ours | HarfBuzz | where it went |
|---|---|---|---|
| U+0605 alone | nothing | `[0]` / `[220]` / `[1531]` | entry 2 |
| ZWNJ inside a word | letters only | letters with a zero-advance gid between | Theoretical |
| ZWJ inside a word | `[1544, 1522]` | `[1544, 1, 1522]` | Theoretical |

The 69 that agree include the ones that would hide a real defect if they did not: لا `[2446, 2451]`, the
basmala with its marks `[3570, 96, 3593, 98, 3961, 96, 1, 55, 1328, 1329, 97, 1396, 1330, 96]`,
محمد `[2835, 95, 2837, 94, 4405, 97, 1396, 1611]`, the tatweel and kashida joins, the hamza forms, the
brackets and guillemets (which is where mirroring shows), and the Arabic-Indic digits.

### The four Quran marks on the platform face

Present. Noto Naskh Arabic carries U+06DD, U+06DE, U+06E9 and U+08F0-U+08F2, and also U+0605,
U+08FF and U+08E3, which Amiri 33df3455 has no glyph for. Measured with fontTools 4.65 on the face
file.

Correction, 2 Jan: an earlier line here said the platform face "shaped all four correctly through our
shaper except the ayah number". That was wrong about U+0605 and U+08E2: the face has them, and our
shaper drops both before the font is asked - entry 2. The ayah ring was item 1 and is fixed.

### What the platform face itself lacks

Seven code points a writer can type: U+088F and U+0892-U+0897, all in Arabic Extended-B. Plus 60 in
the presentation forms, 32 of which are the noncharacters U+FDD0-U+FDEF that no face carries and no
text uses. So the face most programs get boxes nothing that an ordinary Arabic, Persian, Urdu or
Quranic text can hold.

Caveat, stated because it is the difference between this and a device check: this is the Noto Naskh
Arabic file, not the face a given Android build selects. If the device check disagrees, the device
wins and this line is wrong.
