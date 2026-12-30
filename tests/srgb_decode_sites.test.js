import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// EVERY PLACE THIS TREE DECODES sRGB, AS A SET THAT FAILS WHEN THE SET GROWS.
//
// Two hand-written implementations of the blend rule drifted once already: blend_row.h kept the encoded
// lerp when the four Ruu copies moved to light, and the only test that caught it ran in the android job
// behind an APK build. Both parity tests that exist are anchored to a file a human wrote down -
// tests/gfx_copies.test.js discovers copies by looking for `pub struct Canvas`, which cannot see a C
// header, and tests/blend_row_vs_ruu.test.js names blend_row.h by path. Neither fails if a SIXTH copy
// appears.
//
// This one fails on growth. Any implementation of the rule has to either evaluate the sRGB curve or carry
// a table of it, so the files containing the curve's constants or a light table are a set a sixth copy
// cannot avoid joining without also avoiding the curve. The set is declared below; if it changes this test
// goes red and a person decides whether the new member is a copy of the rule that needs a parity entry, or
// something that merely mentions the constant.
//
// WHAT IT DOES NOT CATCH, stated so nobody reads it as more than it is: a sixth copy that carries a
// precomputed table under a name not listed here, in a file that mentions none of these constants, would
// not join the set. The tripwire is on the curve and on the existing table names, not on the idea of
// blending.
const MARKERS = ['0.04045', '12.92', 'ruu_lin_of', 'lin_of['];

// The declared set, with what each member is. Adding a line here is a decision; that is the point.
const DECLARED = [
  // The visual gate's luminance: WCAG relative luminance, which evaluates the FORWARD curve to get
  // from a byte to linear light. It composites nothing, so there is no blend rule to keep in parity
  // - it joins the set because it is a copy of the curve, the same way tests/scale_filter.test.js
  // does, and a change to the curve has to reach it.
  'apps/tools/visual-gate.mjs',
  'compiler/backend/fbrow/blend_row.h',
  'compiler/backend/vendor/sdl3/src/video/SDL_pixels.c',
  'engine/gpu/gfx.llvm.ruu',
  'examples/demo/kitweb/gfx.canvas.ruu',
  'examples/gfx/gfx.ruu',
  'examples/gfx/gfx_fb.ruu',
  'examples/js/chart.umd.js',
  'examples/site/lab/assets/chart.umd.js',
  'tests/alpha_blend_unit.test.js',
  'tests/alpha_dense.test.js',
  'tests/helpers/ink.js',
  'tests/helpers/ink.ruu',
  'tests/rotate_cases/predict30.ruu',
  // The FORWARD curve, used twice: to encode the reference the filtered magnification is graded
  // against, and as a mutation payload that names `lin_of`. It is a copy of the curve and not a copy
  // of the blend rule, so it joins the set as a measurement rather than as a sixth implementation.
  'tests/scale_filter.test.js',
  'tests/subpixel_position.test.js',
];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// This file names the markers as strings, so it matches its own scan. Skipping itself is the one
// exception, and it is stated rather than silent: the alternative is a test that cannot agree with itself.
const SELF = 'tests/srgb_decode_sites.test.js';

// GENERATED OUTPUT, EXCLUDED BY DECLARATION AND NOT BY WHAT IT HAPPENS TO CONTAIN. A directory listed
// here is written by a run, so nothing in it can be a sixth implementation of the blend rule; adding a
// path here is a decision about what this tree GENERATES, and the test prints the list on every run so
// the decision stays visible. Keep the trailing slash: these are directory prefixes.
const GENERATED = [
  'bench/results/',
];

// WHY THIS READS THE FILES GIT TRACKS AND NOT THE WORKING TREE. The set this test protects is a set
// of SOURCE files, and a generated artifact can never be a sixth implementation of the blend rule -
// but a recursive walk cannot tell the two apart, and it has already fired on a benchmark's own
// output: bench/results/perf-<timestamp>.json carries millisecond timings, one of the markers below
// is the bare number 12.92, and a run whose timing landed on that number turned this test red on a
// stopwatch rather than on a copy of the rule (run 50657428990, lane 2, 2026-12-20). `git ls-files`
// is the line between what a person wrote and what a run produced. Do not "fix" this back to a walk.
//
// TRACKED IS NOT ENOUGH ON ITS OWN, and this is the half that was missing. A lane can REWRITE a
// tracked generated file before this test runs: bench/results/latest.json is committed, and the
// bench step in the same lane overwrites it with fresh numbers. `git ls-files` lists it either way,
// and the read below takes the WORKING COPY, so the scan then grades whatever the previous step
// left behind - which is a check whose result depends on where it is run rather than on what it is
// checking. Run 52183266613, lane 1, 2026-12-28: a timing that landed on 12.92 turned this red.
// So the generated paths are excluded BY DECLARATION, and the exclusion is printed.
function trackedFiles(dir) {
  let out;
  try {
    out = execFileSync('git', ['ls-files', '-z'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    // A scan that cannot enumerate the tree would pass on an empty set, which is the defect this
    // whole file exists to catch. Fail loudly instead.
    throw new Error(`git ls-files failed in ${dir}, so this test cannot say what the tree contains: ${e.message}`);
  }
  return out.split('\0').filter(Boolean);
}

function scan(dir) {
  const out = [];
  const excluded = [];
  for (const rel of trackedFiles(dir)) {
    if (rel === SELF) continue;
    const norm = rel.split('\\').join('/');
    if (GENERATED.some((g) => norm.startsWith(g))) { excluded.push(norm); continue; }
    const p = join(dir, rel);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (!st.isFile()) continue;
    if (st.size > 4 * 1024 * 1024) continue;
    let text;
    try { text = readFileSync(p, 'utf8'); } catch { continue; }
    if (MARKERS.some((m) => text.includes(m))) out.push(norm);
  }
  return { found: out, excluded };
}

test('the set of files that decode sRGB equals the declared set, so a sixth copy cannot arrive unnoticed', (t) => {
  const { found: raw, excluded } = scan(root);
  const found = raw.sort();
  t.diagnostic(`excluded ${excluded.length} generated file(s) under ${GENERATED.join(', ')}: ${excluded.join(', ') || 'none tracked'}`);
  assert.deepEqual(found, [...DECLARED].sort(),
    'the set of files that decode sRGB changed. If the new member is another implementation of the blend '
    + 'rule, it needs a parity entry in tests/alpha_dense.test.js or tests/blend_row_vs_ruu.test.js before '
    + 'it is added here; if it only mentions a constant, add it to DECLARED with a note saying which.');
});
