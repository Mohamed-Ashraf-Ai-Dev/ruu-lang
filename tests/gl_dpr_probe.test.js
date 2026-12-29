// The GL surface must render at device resolution. This runs the probe page at two device scale
// factors in headless Chrome and reads the one JSON line it prints: canvas size, drawing buffer
// size, and how many pixels of a known scene (a scissored white rect on black) are lit.
//
// WHY THE ASSERTIONS ARE SHAPED THIS WAY. "The two lines differ" is not the test: a host that
// fixes the backing store but leaves the viewport in logical units draws a ninth of the picture in
// a corner, and that line differs from the 1x line too. So the test asserts the lit COUNT
// multiplies by exactly nine and the lit FRACTION stays a quarter - the numbers a correct fix
// produces and a corner-drawing fix does not.
//
// An empty page is a failure, not a pass: the module import from file:// needs
// --allow-file-access-from-files, and without it the page prints nothing at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { dumpPageWhenReady, GL_ARGS } from './_chrome_page.mjs';
import { RATIOS, FRACTIONAL_RATIOS, ratioName, chromeArgsForRatio } from './_render_ratios.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const page = 'file://' + join(here, 'gl_dpr_probe.html');

const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const chrome = have('google-chrome', ['--version']);

const measure = async (dpr) => {
  const r = await dumpPageWhenReady(page, { deadlineMs: 30000, args: chromeArgsForRatio(dpr, [...GL_ARGS, '--allow-file-access-from-files']) });
  assert.ok(r.ready, `the probe page did not signal ready at dpr ${dpr} (timedOut=${r.timedOut}, boot=${r.boot}, error=${r.error}); an empty page is a broken instrument, not a pass`);
  const m = /\{"dpr".*\}/.exec(r.html);
  assert.ok(m, `the probe printed no JSON line at dpr ${dpr}; the page ran but produced nothing, which is a failure of the instrument`);
  return JSON.parse(m[0]);
};

// THE WHOLE-NUMBER RATIOS, EACH AGAINST RATIO 1. 3 is what the phone reports and 2 is the cheap
// control; a surface that is right at even ratios and wrong at odd ones is exactly the shape a
// single ratio-2 run would bless.
for (const dpr of RATIOS) {
  test(ratioName('the GL surface renders at device resolution, and its lit fraction does not change', dpr), { skip: !chrome, timeout: 180000 }, async () => {
    const one = dpr === 1 ? await measure(1) : await measure(1);
    const n = dpr === 1 ? one : await measure(dpr);

    // 1x is the control: the backing store is the logical size and a quarter of it is lit.
    assert.equal(one.dpr, 1);
    assert.deepEqual([one.logical_w, one.logical_h], [360, 640]);
    assert.deepEqual([one.drawing_buffer_w, one.drawing_buffer_h], [360, 640]);
    assert.equal(one.total_px, 360 * 640);
    assert.equal(one.white_px, 360 * 640 / 4);

    // At the ratio: the backing store follows it, the CSS box stays logical, and the same scene is
    // drawn at device resolution rather than stretched.
    assert.equal(n.dpr, dpr);
    assert.deepEqual([n.logical_w, n.logical_h], [360, 640], 'the logical size does not move with the ratio');
    assert.deepEqual([n.drawing_buffer_w, n.drawing_buffer_h], [360 * dpr, 640 * dpr], `the drawing buffer is the logical size times ${dpr}`);
    assert.deepEqual([n.canvas_width, n.canvas_height], [360 * dpr, 640 * dpr]);
    assert.equal(n.total_px, dpr * dpr * one.total_px);
    assert.equal(n.white_px, dpr * dpr * one.white_px, `the lit count is the ratio squared times the 1x count at ${dpr}`);

    // And the fraction, so a corner-drawn picture fails: it would light the same COUNT as 1x on a
    // nine-times buffer, which is a ninth of the frame rather than a quarter.
    assert.equal(n.white_px / n.total_px, one.white_px / one.total_px);
  });
}

// A RATIO THAT IS NOT A WHOLE NUMBER. 1.5 is a 150% Windows display and a zoomed browser. The logical
// size stays, the buffer is 1.5 times it, and the scene still covers a quarter of the frame - which is
// the assertion that a viewport in logical units and a buffer in device units still agree when the
// ratio is fractional, the configuration a truncation is most likely to break.
for (const dpr of FRACTIONAL_RATIOS) {
  test(ratioName('the GL surface keeps its lit fraction at a fractional ratio', dpr), { skip: !chrome, timeout: 180000 }, async () => {
    const n = await measure(dpr);
    assert.equal(n.dpr, dpr);
    assert.deepEqual([n.logical_w, n.logical_h], [360, 640]);
    assert.deepEqual([n.drawing_buffer_w, n.drawing_buffer_h], [Math.round(360 * dpr), Math.round(640 * dpr)],
      `the drawing buffer is the logical size times ${dpr}, rounded to whole pixels`);
    // The scissor is 180x320 logical, which is 270x480 device pixels at 1.5: a quarter of the frame
    // either way. The tolerance is for the edge the browser antialiases, not for a wrong scale - a
    // corner-drawn picture would be a ninth of the frame.
    const fraction = n.white_px / n.total_px;
    assert.ok(Math.abs(fraction - 0.25) < 0.01, `the lit fraction is ${fraction.toFixed(4)} at ${dpr}, not a quarter`);
  });
}
