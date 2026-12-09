# Scheherazade New, as a shaping test fixture

`ScheherazadeNew-Regular.ttf`, sha256 `794bac8dc9e83d1d620bc471ea694f5f31d0965ce8006490a79dfc51a2d283b3`,
from the SIL Scheherazade New project (https://software.sil.org/scheherazade/), SIL Open Font License 1.1.

It is here for one reason: the shipped Amiri face has neither `uni0647.fina.allah` nor the
shadda-kasra ligature `uni0651064E`, so the 360-string parity suite cannot test the substitutions that
produce them. `tests/arabic_candidate_face.test.js` shapes the strings that reach them and compares
against HarfBuzz's output for this exact file.

Do not subset it. A subset would be smaller and would drift from the face the test claims to be about,
and it would drift toward passing.
