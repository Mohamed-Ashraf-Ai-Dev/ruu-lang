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

const here = dirname(fileURLToPath(import.meta.url));
const page = 'file://' + join(here, 'gl_dpr_probe.html');

const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const chrome = have('google-chrome', ['--version']);

const measure = async (dpr) => {
  const r = await dumpPageWhenReady(page, { deadlineMs: 30000, args: [...GL_ARGS, '--allow-file-access-from-files', `--force-device-scale-factor=${dpr}`] });
  assert.ok(r.ready, `the probe page did not signal ready at dpr ${dpr} (timedOut=${r.timedOut}, boot=${r.boot}, error=${r.error}); an empty page is a broken instrument, not a pass`);
  const m = /\{"dpr".*\}/.exec(r.html);
  assert.ok(m, `the probe printed no JSON line at dpr ${dpr}; the page ran but produced nothing, which is a failure of the instrument`);
  return JSON.parse(m[0]);
};

test('the GL surface renders at device resolution, and its lit fraction does not change', { skip: !chrome, timeout: 180000 }, async () => {
  const one = await measure(1);
  const three = await measure(3);

  // 1x is the control: the backing store is the logical size and a quarter of it is lit.
  assert.equal(one.dpr, 1);
  assert.deepEqual([one.logical_w, one.logical_h], [360, 640]);
  assert.deepEqual([one.drawing_buffer_w, one.drawing_buffer_h], [360, 640]);
  assert.equal(one.total_px, 360 * 640);
  assert.equal(one.white_px, 360 * 640 / 4);

  // 3x: the backing store follows the ratio, the CSS box stays logical, and the same scene is
  // drawn at device resolution rather than stretched.
  assert.equal(three.dpr, 3);
  assert.deepEqual([three.logical_w, three.logical_h], [360, 640]);
  assert.deepEqual([three.drawing_buffer_w, three.drawing_buffer_h], [1080, 1920]);
  assert.deepEqual([three.canvas_width, three.canvas_height], [1080, 1920]);
  assert.equal(three.total_px, 9 * one.total_px);
  assert.equal(three.white_px, 9 * one.white_px);
  assert.equal(three.white_px, 1080 * 1920 / 4);

  // And the fraction, so a corner-drawn picture fails: it would light the same COUNT as 1x on a
  // nine-times buffer, which is a ninth of the frame rather than a quarter.
  assert.equal(three.white_px / three.total_px, one.white_px / one.total_px);
});
