#!/bin/sh
# mawaqit's whole host proof, in one command, failing on the first thing that is not true.
#
#   sh apps/mawaqit/proof/proof.sh
#
# It checks four separate things, in the order that makes a failure mean something:
#   1. the embedded fixture is exactly what proof/prayer_times.fixture says (a regenerated module
#      that differs from the committed one is a silent change to what the device asserts);
#   2. every one of the 35 rows matches the app's own arithmetic within two minutes;
#   3. the app's decisions - next prayer, countdown, settings round trip, the alarm instants - hold,
#      the six rows fit the surface at every size, and no string is drawn wider than the slot it was
#      given (the last two are arithmetic and a real-font measurement respectively, never a picture);
#   4. the check CAN go red: one row is moved by 30 minutes and the run must fail. A green that
#      cannot fail is not evidence, and this is the cheapest place to prove the difference.
set -u
cd "$(dirname "$0")/../../.." || exit 1
FAIL=0
say() { echo "$@"; }
bad() { echo "FAIL: $*"; FAIL=1; }

say "== 1. the embedded fixture matches its source"
node apps/mawaqit/proof/gen_fixture.mjs || bad "gen_fixture.mjs failed"
if ! git diff --exit-code --quiet -- apps/mawaqit/fixture_data.ruu; then
  bad "apps/mawaqit/fixture_data.ruu differs from what proof/gen_fixture.mjs writes: regenerate and commit it"
fi

say "== 2+3. the fixture rows and the app's decisions"
if ! node bin/ruu.js test apps/mawaqit/proof/fixture_test.ruu --module-root=apps/mawaqit --fs-root=apps/mawaqit/proof; then
  bad "the proof tests failed"
fi
if ! node bin/ruu.js test apps/mawaqit/proof/layout_test.ruu --module-root=apps/mawaqit; then
  bad "the layout tests failed: the six rows do not fit some screen"
fi
# The width rule, with the real faces: slow on the interpreter (it parses two fonts), which is why
# it is a run and not a test - a test gets five seconds and a million steps.
if ! node bin/ruu.js run apps/mawaqit/proof/textfit_selftest.ruu --module-root=apps/mawaqit --module-root=engine/gpu/android > /tmp/mawaqit-textfit.txt 2>&1; then
  bad "the text-fit selftest did not run"
fi
grep -E '^textfit (face|short|long|budgets|tight)' /tmp/mawaqit-textfit.txt
if ! grep -q 'textfit places=9 .*bad=0' /tmp/mawaqit-textfit.txt; then
  bad "the text-fit selftest reported a string drawn wider than its slot, or a place name that did not fit"
fi
# THE FACE, ASKED TWO QUESTIONS, because a picture of unjoined letters cannot say whether the face or
# the shaper is at fault. The device dump prints these same lines through kitfont; this is the host
# control, and it has to be able to tell the two cases apart or the device line it mirrors says
# nothing: the embedded Amiri must substitute in "بب" (two positions of one letter, two glyph ids)
# and the Latin subset, which has no GSUB at all, must come back at its cmap ids.
if ! node bin/ruu.js run apps/mawaqit/proof/form_probe.ruu --module-root=apps/mawaqit --module-root=engine/gpu/android > /tmp/mawaqit-formprobe.txt 2>&1; then
  bad "the form probe did not run"
fi
grep -E '^probe ' /tmp/mawaqit-formprobe.txt
if ! grep -q 'probe word=bb .*same_cmap=0' /tmp/mawaqit-formprobe.txt; then
  bad "the joining face did not substitute in بب: the probe cannot tell a joining face from an isolated one"
fi
if ! grep -q 'probe word=latin .*same_cmap=2' /tmp/mawaqit-formprobe.txt; then
  bad "the Latin face answered at its cmap ids where it has no GSUB, so the probe's red direction is broken"
fi
# THE COLD-START NUMBER'S ARITHMETIC, with known answers: a normal interval, a start after the end, a
# missing start, a missing end, and the clock mix that lands in the trillions. The bound is a clock
# check as well as a hang check, which is why plausible() is tested at its edges.
if ! node bin/ruu.js run apps/mawaqit/proof/startup_test.ruu --module-root=apps/mawaqit --module-root=engine/gpu/android > /tmp/mawaqit-startup.txt 2>&1; then
  bad "the startup arithmetic test did not run"
fi
grep -E '^startup_test ' /tmp/mawaqit-startup.txt
if ! grep -q 'startup_test pass=18 fail=0' /tmp/mawaqit-startup.txt; then
  bad "the cold-start arithmetic is wrong: see the FAIL lines above"
fi
# THE CHANNEL READ ITSELF IS NOT FIXTURED HERE: channel::claim reads the wrapper's session-numbered
# file, and a hand-written one would be testing the wrapper's numbering rather than this app. What the
# parser does with a payload is tested above; what the wrapper sends is the device run's job.
# EVERY TEXT PAIR ON THE MAIN SCREEN, measured rather than eyeballed: WCAG luminance against the
# colours screen.ruu reports, so the test cannot agree with a bug it was written to catch. The pair
# that failed was the highlighted row's name in gold on the highlighted fill (3.70:1) and its time in
# muted on the same fill when Sunrise is next (3.21:1); bad= must be 0 and the old pairs are printed
# to show they still fail.
if ! node bin/ruu.js run apps/mawaqit/proof/contrast_test.ruu --module-root=apps/mawaqit --module-root=engine/gpu/android > /tmp/mawaqit-contrast.txt 2>&1; then
  bad "the contrast test did not run"
fi
grep -E '^contrast ' /tmp/mawaqit-contrast.txt
if ! grep -q 'contrast bad=0' /tmp/mawaqit-contrast.txt; then
  bad "a text pair on the main screen is below the 4.5:1 floor, or the highlighted row is gold again"
fi
# WHERE A MIXED LINE'S GLYPHS ACTUALLY LAND. "بعد ٣٨ د" is three runs - Arabic at level 1, the digits
# at level 2, then the trailing space and د back at level 1 - and the rule is about the whole line,
# not a run: reading right to left every glyph is left of the one before it, except inside an even
# run, where the digits run left to right inside their slot. violations=0 is that rule holding, and
# this probe is why a change that would have broken it was stopped before it was committed.
if ! node bin/ruu.js run apps/mawaqit/proof/placement_probe.ruu --module-root=apps/mawaqit --module-root=engine/gpu/android > /tmp/mawaqit-placement.txt 2>&1; then
  bad "the placement probe did not run"
fi
grep -E '^(levels|place) ' /tmp/mawaqit-placement.txt
if ! grep -q 'levels countdown | 1 1 1 1 2 2 1 1' /tmp/mawaqit-placement.txt; then
  bad "the countdown no longer resolves to the three runs it should: the bidi levels moved"
fi
if grep -q 'violations=[1-9]' /tmp/mawaqit-placement.txt; then
  bad "a line is not in right-to-left order across its runs: a glyph is placed to the right of the one before it"
fi
# A PREFIX THAT PARSES IS NOT A FACE THAT IS COMPLETE. sysfont::open used to stop at the first prefix
# that parsed, and parse_face needs only the five tables at the front of a font, so a device face
# could be opened from 64 KB of a 320 KB file with GSUB - where the Arabic positional forms live -
# left behind. The probe holds both ends against a real font: the whole Amiri must open AND its
# bytes_read must be more than 65536 (the widening is the fix; a number equal to the prefix is the
# bug coming back), and the same font cut to 64 KB must be refused with the numbers that say why.
node apps/mawaqit/proof/gen_amiri.mjs
if ! node bin/ruu.js run apps/mawaqit/proof/prefix_probe.ruu --module-root=apps/mawaqit --module-root=engine/gpu/android > /tmp/mawaqit-prefix.txt 2>&1; then
  bad "the prefix probe did not run"
fi
grep -E '^prefix ' /tmp/mawaqit-prefix.txt
if ! grep -q 'prefix full bytes_read=[0-9]* widened=true' /tmp/mawaqit-prefix.txt; then
  bad "the whole font did not widen past the first prefix that parsed, so a device face can still be opened incomplete"
fi
if ! grep -q 'prefix cut refused sysfont::truncated' /tmp/mawaqit-prefix.txt; then
  bad "a font cut to 64 KB was opened instead of refused: a face with tables past its end is being drawn"
fi
rm -f apps/mawaqit/proof/_amiri.ttf apps/mawaqit/proof/_amiri64.ttf
if ! node bin/ruu.js test apps/mawaqit/proof/alarm_test.ruu --module-root=apps/mawaqit; then
  bad "the alarm-plan tests failed: a prayer is armed at the wrong instant or the wrong day"
fi
if ! node bin/ruu.js run apps/mawaqit/proof/selftest.ruu --module-root=apps/mawaqit > /tmp/mawaqit-selftest.txt 2>&1; then
  bad "the host selftest did not run"
fi
sed -n 1,40p /tmp/mawaqit-selftest.txt
if ! grep -q 'mawaqit fixture rows=35 bad=0' /tmp/mawaqit-selftest.txt; then
  bad "the selftest did not report 35 fixture rows with no disagreement"
fi

say "== the second independent source"
if command -v python3 >/dev/null 2>&1 && python3 -c "import astral" 2>/dev/null; then
  if ! ( cd apps/mawaqit/proof && python3 gen_fixture_astral.py > /tmp/astral-now.fixture 2>/dev/null ); then
    bad "gen_fixture_astral.py failed"
  elif ! cmp -s apps/mawaqit/proof/prayer_times_astral.fixture /tmp/astral-now.fixture; then
    bad "the committed astral fixture differs from a fresh run of its generator: regenerate and commit it"
  else
    say "   the astral fixture is exactly what its generator produces"
  fi
else
  say "   astral is not installed here, so the second source's fixture is used as committed (pip install astral to regenerate it)"
fi

say "== 4. the check can go red"
TMP=$(mktemp -d)
# Move the first data row's Fajr by 30 minutes (05:21 -> 05:51): a drift the check must catch.
sed 's/^cairo|30.0444|31.2357|2026-01-15|05:21|/cairo|30.0444|31.2357|2026-01-15|05:51|/' \
  apps/mawaqit/proof/prayer_times.fixture > "$TMP/prayer_times.fixture"
if cmp -s apps/mawaqit/proof/prayer_times.fixture "$TMP/prayer_times.fixture"; then
  bad "the mutation did not change the fixture, so the red check below would prove nothing"
else
  if node bin/ruu.js test apps/mawaqit/proof/fixture_test.ruu --module-root=apps/mawaqit --fs-root="$TMP" > "$TMP/red.txt" 2>&1; then
    bad "a fixture row moved by 30 minutes still passed: the check cannot fail"
  else
    say "   moved one row by 30 minutes and the run failed as it must:"
    grep -E 'FAIL fajr|fixture rows' "$TMP/red.txt" | head -3 | sed 's/^/   /'
  fi
fi
rm -rf "$TMP"

if [ "$FAIL" -ne 0 ]; then
  echo "mawaqit proof: FAILED"
  exit 1
fi
echo "mawaqit proof: OK"
