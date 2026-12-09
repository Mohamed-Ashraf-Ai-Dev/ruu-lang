# Scheherazade New, as a shaping test fixture

`ScheherazadeNew-Regular.ttf`, sha256 `794bac8dc9e83d1d620bc471ea694f5f31d0965ce8006490a79dfc51a2d283b3`,
from the SIL Scheherazade New project (https://software.sil.org/scheherazade/), SIL Open Font License 1.1.

The file is Scheherazade New **4.500**, the release of 15 April 2026 (the version is also in the font's
own name table, name ID 5). `OFL.txt` beside it is that release's licence file, taken verbatim from
`https://raw.githubusercontent.com/silnrsi/font-scheherazade/v4.500/OFL.txt` (4,401 bytes, sha256
`43a9d664d0d2551f`), and its copyright line is the same one the font carries in its own name table:
"Copyright (c) 1994-2026, SIL Global (https://www.sil.org/), with Reserved Font Names
\"Scheherazade\" and \"SIL\"." So the font, its version, its terms and its sha256 can all be checked
without leaving this repository.

It is here for one reason: the shipped Amiri face has neither `uni0647.fina.allah` nor the
shadda-kasra ligature `uni0651064E`, so the 360-string parity suite cannot test the substitutions that
produce them. `tests/arabic_candidate_face.test.js` shapes the strings that reach them and compares
against HarfBuzz's output for this exact file.

Do not subset it. A subset would be smaller and would drift from the face the test claims to be about,
and it would drift toward passing.
