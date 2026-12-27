# Arabic: every gap that shows, ordered by what a reader notices

Status, 16 Dec: entry 1 is FIXED and proved on this branch - see its State line. Everything below it
is still open and still measured.

Measured 12 Dec 2026 on three faces: the platform face (Noto Naskh Arabic, 307,592 B, 1,551 code
points) and the full Amiri face the release now ships (33df3455, 414,336 B, 5,681 glyphs; the subset
face this list was first measured against, 7ed3a068, 319,412 B, 4,324 glyphs, is no longer what the
tree carries - the numbers below that name it are kept because they are the measurement that was
taken, not because that face still ships). Ours against HarfBuzz 15.0.0 /
uharfbuzz 0.56.4 on the same face, same size, same features. A gap with no consequence on a face
anyone can load is not in the list; it is at the bottom under Theoretical.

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

## 2. If a program bundles Amiri, 47 code points are empty boxes.

Letters U+08A1-U+08B4 and U+08BE-U+08C7 (African, Saraiki, Rohingya orthographies); marks
U+08D3-U+08E3 and U+08FF (Quranic annotation signs, the iqlab mark, the turned damma below).

Measured: "ࢡ ࢢ" shapes to `[0, 1, 0]` - two `.notdef` boxes - on both Amiri faces. The platform face
renders both.

He only meets this in text that uses those letters, which is why it sits below the ayah marker. When
it happens it is a box, not a wrong shape.

## 3. The release face had no Quran furniture at all. LANDED with the face.

The subset face the release carried then (7ed3a068) had none of U+06DD, U+06DE, U+06E9, U+08F0-U+08F2.
On that face "۝١٢" shaped to `[0, 96, 97]`: ring glyph 0, plain digits. The face the tree ships now is
the full one, which has all four, and so does the platform face.

This is a face fact, not a shaper fact, and it stops being a language defect the moment programs use
the platform face - which is the decision that was taken.

## 4. Nothing else on the platform face, measured rather than assumed.

Ours against HarfBuzz, logical order, on Noto Naskh Arabic:

| string | ours | HarfBuzz |
|---|---|---|
| الله | `[8, 70, 68, 81]` | `[8, 70, 68, 81]` |
| شَّ | `[32, 299, 374, 380]` | `[32, 299, 374, 380]` |
| بـــــاب | `[19, 323, 107, 107, 107, 107, 107, 9, 14, 323]` | identical |
| ۞ rub el hizb | `[189]` | `[189]` |
| ۩ sajdah | `[190]` | `[190]` |
| نُورࣱ | `[19, 288, 381, 96, 28, 387]` | identical |

So there are no marks landing a pixel off on the face that most programs will get, and no wrong words.

## Theoretical: no consequence on any face we ship

- **Allah final heh** (nested single substitution inside ChainContextSubst format 3). On Scheherazade
  New only: HarfBuzz ends الله with glyph 1576, we end it with 1143. On Amiri and on the platform face
  both agree, so nothing shows today.
- **Shadda + kasra mark ligature** under mark filtering set 3. On Scheherazade only: HarfBuzz forms
  one ligature glyph (1674), we emit two marks (1348 1342).
- **calt kashida.** Could not reproduce on any face. Kashida strings match HarfBuzz glyph for glyph on
  both faces we ship. Withdrawn as a finding; kept here as an open question, not a defect.
- **ContextSubst formats 1 and 2** are absent from main. `fix/gpos-records` has them; unmeasured, so
  no consequence is claimed.

## The four Quran marks on the platform face

Present. Noto Naskh Arabic carries U+06DD, U+06DE, U+06E9 and U+08F0-U+08F2, and also U+0605,
U+08FF and U+08E3, which neither Amiri face has. Measured with fontTools 4.65 on the face file, and
the same face shaped all four correctly through our shaper except the ayah number, which is item 1.

Caveat, stated because it is the difference between this and a device check: this is the Noto Naskh
Arabic file, not the face a given Android build selects. If the device check disagrees, the device
wins and this line is wrong.
