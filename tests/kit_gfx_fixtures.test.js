// FOUR KIT FIXTURES THAT NOTHING RAN, RUN.
//
// tests/kit/path_fill, path_speed, shadow_row and frame_steps are .ruu programs that print their own
// arithmetic and a FAIL line when a check does not hold. Until this file existed, no test built them
// and no workflow step walked them: the numbers in the patches that added them lived in a message, and
// a fixture that nothing runs is a number nobody can re-measure in a month.
//
// WHAT IS ASSERTED AND WHAT IS ONLY RECORDED. path_fill, shadow_row and frame_steps each carry real
// checks - they print FAIL and count a failure - so their output is asserted, and the assertions here
// read the numbers rather than the OK line alone: a rectangle that equals fill_rect, a star whose two
// fill rules disagree, a circle whose differing pixels are all on the rim, zero differing pixels of
// 307,200, and the step accumulator's own remainders. path_speed measures milliseconds, so it is RUN
// AND RECORDED, not gated: a timing gate on a shared runner fails on a busy neighbour, and a number a
// person can diff between runs is the thing worth having.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostShim } from './_shim.js';

const ZIG = process.env.RUU_ZIG;
const SHIM = hostShim();
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
// IN CI A MISSING TOOLCHAIN FAILS THE LANE RATHER THAN SKIPPING: a gate that skips itself where it
// matters is the same absence with a green tick on it. Run by hand without zig, it says so loudly.
const CI_REQUIRED = ['true', '1'].includes(String(process.env.CI)) || String(process.env.RUU_KIT_FIXTURES_REQUIRED) === '1';
const missing = [];
if (!ZIG) missing.push('RUU_ZIG (the llvm backend)');
if (!SHIM) missing.push('the host shim (tests/_shim.js)');
const skip = missing.length === 0 || CI_REQUIRED
  ? false
  : `not run, this gate needs ${missing.join(', ')} and ${missing.length > 1 ? 'they are' : 'it is'} absent here`;

function runFixture(fixture) {
  const out = mkdtempSync(join(tmpdir(), `kit-${fixture}-`));
  const b = spawnSync('node', [ruu, 'build', `tests/kit/${fixture}/main.ruu`, '--backend=llvm', `--link=${SHIM}`,
    // examples/kit-demo last: it is where font_plex and font_data live, and the four fixtures that
    // need no font still resolve theirs from the two roots above, which are searched first.
    '--cap=env', '--module-root=engine/gpu', '--module-root=compiler/stdruu', '--module-root=examples/kit-demo', `--out=${out}`],
  { encoding: 'utf8', cwd: root, env: { ...process.env, RUU_ZIG: ZIG }, maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, `building tests/kit/${fixture}/main.ruu failed:\n${b.stdout}${b.stderr}`);
  // THE FIXTURES WRITE out/<name>.ppm, and a fresh checkout has no out/, so every one of them printed
  // ppm_failed=fs::not_found and a reader had to work out that the word failed was not a failure. The
  // run gets a cwd that already has out/ in it: the fixtures read nothing from their working
  // directory, so this changes only where the picture lands.
  const work = join(out, 'work');
  mkdirSync(join(work, 'out'), { recursive: true });
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: work, maxBuffer: 32 * 1024 * 1024 });
  assert.equal(r.status, 0, `tests/kit/${fixture}/main.ruu exited ${r.status}:\n${r.stdout}${r.stderr}`);
  return r.stdout;
}

// A fixture that prints FAIL has a check that did not hold, whatever else it printed, and OK is what
// a fixture prints only when its own failure count is zero.
function assertClean(name, stdout) {
  const failed = stdout.split('\n').filter((l) => l.startsWith('FAIL'));
  assert.deepEqual(failed, [], `${name} reported failures:\n${failed.join('\n')}\n\nfull output:\n${stdout}`);
  assert.match(stdout, /^OK$/m, `${name} did not print OK, so its own failure count was not zero:\n${stdout}`);
}

test('path_fill: a path agrees with fill_rect, the two fill rules disagree where they must, a triangle covers its area, a circle differs only on its rim', { skip }, () => {
  const out = runFixture('path_fill');
  assertClean('path_fill', out);

  const rect = out.match(/^rect: path (\d+) fill_rect (\d+)$/m);
  assert.ok(rect, `no rectangle line:\n${out}`);
  assert.equal(rect[1], rect[2], 'a rectangle drawn as a path is not the rectangle fill_rect draws');

  const star = out.match(/^star centre: nonzero (\d+) even-odd (\d+)$/m);
  assert.ok(star, `no star line:\n${out}`);
  assert.notEqual(star[1], star[2], 'the star\'s middle is the same under nonzero and even-odd, so the two rules are not being distinguished');

  const tri = out.match(/^triangle coverage (\d+) want (\d+) error (-?\d+)/m);
  assert.ok(tri, `no triangle line:\n${out}`);
  const covered = Number(tri[1]);
  const want = Number(tri[2]);
  assert.ok(Math.abs(covered - want) / want < 0.01,
    `the triangle's coverage ${covered} is not within 1% of its analytic area ${want}, so an edge or a winding is wrong`);

  const circle = out.match(/^circle: coverage path (\d+) primitive (\d+) difference \d+%, (\d+) pixels differ, (\d+) of them away from the rim$/m);
  assert.ok(circle, `no circle line:\n${out}`);
  assert.equal(circle[4], '0', `the circle differs from fill_circle on ${circle[3]} pixels, ${circle[4]} of them away from the rim`);
});

test('shadow_row: one shadow through two writers is the same pixels, 56 cases and no differing pixel', { skip }, () => {
  const out = runFixture('shadow_row');
  assertClean('shadow_row', out);

  const pixels = out.match(/^differing_pixels=(\d+) of (\d+)$/m);
  assert.ok(pixels, `no differing-pixel count:\n${out}`);
  assert.equal(pixels[1], '0', `the two shadow writers disagree on ${pixels[1]} of ${pixels[2]} pixels`);
  assert.equal(pixels[2], '307200', `the pixel count is ${pixels[2]}, not the 640x480 canvas this fixture draws`);

  const cases = out.match(/^cases=(\d+) failures=(\d+)$/m);
  assert.ok(cases, `no case count:\n${out}`);
  assert.equal(cases[2], '0', `${cases[2]} of ${cases[1]} shadow cases failed`);
  assert.equal(cases[1], '56', `the matrix ran ${cases[1]} cases, not the 54 shapes plus 2 clips it is built from`);
});

test('frame_steps: the step accumulator gives 5 steps at 16 ms, 1 2 1 2 2 at 10 ms, and drops a stall\'s backlog', { skip }, () => {
  const out = runFixture('frame_steps');
  assertClean('frame_steps', out);

  assert.match(out, /^16ms x5 at 16ms step = 5 steps, acc 0$/m,
    `16 ms frames at a 16 ms step are not five steps with no remainder:\n${out}`);
  assert.match(out, /^16ms x5 at 10ms step = 1 2 1 2 2 = 8, acc 0$/m,
    `16 ms frames at a 10 ms step are not 1 2 1 2 2 with no remainder:\n${out}`);

  const stall = out.match(/^200ms stall at 8ms step, max 4 = (\d+) steps, acc (\d+)$/m);
  assert.ok(stall, `no stall line:\n${out}`);
  assert.equal(stall[1], '4', `a 200 ms stall at an 8 ms step ran ${stall[1]} steps instead of the clamp of 4`);
  assert.ok(Number(stall[2]) < 8, `the stall kept ${stall[2]} ms of backlog instead of dropping it, so the next frame pays it`);
});

test('overflow: a row that needs 399px inside 120px paints nothing outside its own rect', { skip }, () => {
  const out = runFixture('overflow');
  assertClean('overflow', out);

  // THE CLIP IS THE CLAIM. A row whose label and number together need 399 px is laid out in a 120 px
  // row; before a box clipped its own drawing, that row painted across the whole canvas (2788 pixels
  // of a 1080x600 canvas outside its own rect, measured by removing the clip). The check is the pixel
  // count outside the rect that is not the background, so it does not depend on which glyphs land
  // where.
  const rect = out.match(/^row_rect=(-?\d+),(-?\d+),(\d+),(\d+) pixels_outside=(\d+)$/m);
  assert.ok(rect, `no row_rect line:\n${out}`);
  assert.equal(rect[5], '0', `the row painted ${rect[5]} pixels outside its own ${rect[3]}x${rect[4]} rect, so a box does not clip its own drawing`);

  const over = out.match(/^rows_over_bounds=(\d+)$/m);
  assert.ok(over, `no rows_over_bounds line:\n${out}`);
  assert.ok(Number(over[1]) > 0, 'no row in this fixture needs more than its width, so the clip is never asked to do anything and the zero above means nothing');
});

test('flexprobe: a flexible child takes what is left, and the row says so when it cannot', { skip }, (t) => {
  const out = runFixture('flexprobe');
  // A PROBE, NOT A CHECK: the fixture prints a line per width and no OK, because the question it
  // answers is what a row does at 360, 240 and 120, not whether one number is right. What is
  // asserted here is the invariant across the five rows.
  const rows = [...out.matchAll(/^W=(\d+) label_fill=(true|false) label_w=(\d+) num_w=(\d+) outside=(\d+) overflows=(true|false)$/gm)];
  assert.equal(rows.length, 5, `expected five rows, got ${rows.length}:\n${out}`);
  for (const r of rows) {
    const [, W, fill, labelW, , outside, over] = r;
    // A row that paints outside itself is exactly a row that reports it cannot fit. Either half
    // alone is a lie: pixels outside with overflows=false is a clip that lied, and overflows=true
    // with nothing outside is a signal nobody needed.
    assert.equal(Number(outside) > 0, over === 'true',
      `at W=${W} fill=${fill}: outside=${outside} but overflows=${over}, so the signal and the pixels disagree`);
    // WHAT FILL MEANS, measured rather than assumed: the label and the number together fit the row
    // exactly when the row says it does not overflow, and do not fit when it says it does. A fill
    // child is not "wider than a hug child" - at 240 the hug label is 153 and overflows the row while
    // the fill label shrinks to 118 and fits, which is the whole point of the property.
    const need = Number(labelW) + Number(r[4]);
    if (over === 'false') assert.ok(need <= Number(W), `at W=${W} fill=${fill} the row says it fits but ${labelW}+${r[4]}=${need} is wider than ${W}`);
    else assert.ok(need > Number(W), `at W=${W} fill=${fill} the row says it overflows but ${labelW}+${r[4]}=${need} fits in ${W}`);
    if (fill === 'true' && over === 'false') {
      // Only against a hug child that FITS: a hug label wider than the row is the overflow case
      // above, and comparing a fill that fits with a hug that does not is comparing two different
      // questions.
      const unfilled = rows.find((o) => o[1] === W && o[2] === 'false' && o[6] === 'false');
      if (unfilled) assert.ok(Number(labelW) >= Number(unfilled[3]),
        `at W=${W} a fill child that fits got ${labelW} where a hug child got ${unfilled[3]}, so fill took nothing from the space left over`);
    }
  }
  const total = out.match(/^total_outside=(\d+)$/m);
  assert.ok(total, `no total_outside line:\n${out}`);
  const sum = rows.reduce((a, r) => a + Number(r[5]), 0);
  assert.equal(Number(total[1]), sum, `total_outside=${total[1]} is not the sum of the rows (${sum})`);
  t.diagnostic(`${rows.map((r) => `W=${r[1]} fill=${r[2]} outside=${r[5]}`).join('; ')}; total_outside=${total[1]}`);
});

test('ellipsis: a label that does not fit is cut at its logical end, and says so', { skip }, () => {
  const out = runFixture('ellipsis');
  assertClean('ellipsis', out);
  const rows = [...out.matchAll(/^W=(\d+) label="(.*)" label_w=(\d+) avail=(\d+) number="(.*)" overflows=(true|false)$/gm)];
  assert.equal(rows.length, 4, `expected four rows, got ${rows.length}:\n${out}`);
  const wide = rows[0];
  assert.ok(wide[2].length > 0, 'the widest row lost its label entirely, so the mark is not being placed at the logical end');
  assert.match(wide[2], /(\.\.\.|\u2026)$/, `the widest row's label "${wide[2]}" does not end in an ellipsis mark`);
  for (const r of rows.slice(1)) {
    assert.equal(r[2], '', `at W=${r[1]} the label is "${r[2]}" where the available width ${r[4]} cannot hold even the mark`);
    assert.equal(r[6], 'true', `at W=${r[1]} the label was dropped and overflows=${r[6]}, so nothing tells the app the label is missing`);
  }
});

test('path_speed: the fill cost is recorded, not gated', { skip }, (t) => {
  const out = runFixture('path_speed');
  const tri = out.match(/^triangle_960k_px_5_fills_ms=(\d+) per_fill_ms=(\d+) rect_1\.92M_px_5_fills_ms=(\d+) per_fill_ms=(\d+)$/m);
  assert.ok(tri, `no speed line:\n${out}`);
  // RECORDED, NOT ASSERTED. The number moves with the machine and with a neighbour's load; what a
  // person needs is that it is printed, parseable and comparable between two runs of two trees.
  t.diagnostic(`triangle 960k px: ${tri[1]} ms for 5 fills, ${tri[2]} ms each; rect 1.92M px: ${tri[3]} ms for 5, ${tri[4]} ms each`);
  assert.ok(Number(tri[2]) > 0, 'the per-fill figure is zero, so the timer did not measure the fills');
});

// THE SHAPED-ARABIC HALF. Three claims, and each one is a number rather than a description, because a
// description passes when nothing was shaped: shaped and unshaped differ in checksum AND in ink
// coverage, joining is narrower than apart, and the caret sits inside the field's inner area after a
// five-grapheme word typed one keystroke at a time.
test('inputarabic: shaping on every keystroke, joining narrower, and the caret between joined letters', { skip }, () => {
  const out = runFixture('inputarabic');
  assertClean('inputarabic', out);
  const num = (k) => {
    const m = new RegExp(`${k}=(-?\\d+)`).exec(out);
    assert.ok(m, `inputarabic printed no ${k}= line:\n${out}`);
    return Number(m[1]);
  };
  const shapedCk = num('shaped_ck');
  const apartCk = num('apart_ck');
  const shapedPx = num('shaped_px');
  const apartPx = num('apart_px');
  assert.notEqual(shapedCk, apartCk,
    `shaped and unshaped have the same checksum (${shapedCk}), so nothing was shaped and every other assertion here would pass for the wrong reason`);
  assert.notEqual(shapedPx, apartPx, `shaped and unshaped cover the same ink (${shapedPx}), so nothing was shaped`);
  const shapedW = num('shaped_w');
  const apartW = num('apart_w');
  assert.ok(shapedW < apartW, `the shaped pair must be narrower than the letters drawn apart: shaped ${shapedW} against apart ${apartW}`);
  const prefixW = num('prefix_w');
  const caretX = num('caret_x');
  const right = num('right');
  assert.ok(prefixW > 0, `the shaped prefix has no width (${prefixW})`);
  assert.ok(caretX > 0 && caretX < right, `the caret at ${caretX} is not inside a field whose right edge is ${right}`);
  assert.equal(num('fails'), 0, `the fixture reported its own failures:\n${out}`);
});
