// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Golden-image baselines: the canvas pixels of the two demo apps against a stored reference,
// so any change another agent makes shows up as a pixel diff instead of a surprise later.
//
//   node tools/webharness/runner.mjs baseline
//   RUU_WEB_UPDATE_BASELINE=1 node tools/webharness/runner.mjs baseline   # re-record
//
// A mismatch writes the reference, the new image and a red diff image into the run's
// artifacts directory. The tolerance is loose enough for a different Chrome build's
// antialiasing and tight enough to catch a moved shape or a lost label.
import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, encode, compare, diffImage } from '../png.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const baselineDir = join(here, '..', 'baselines');
const update = !!process.env.RUU_WEB_UPDATE_BASELINE;

async function check(page, name, { selector, tolerance = 24, budget = 0.01, artifacts }) {
  const img = await page.screenshot({ selector });
  const file = join(baselineDir, `${name}.png`);
  if (update) {
    mkdirSync(baselineDir, { recursive: true });
    writeFileSync(file, encode(img));
    return;
  }
  assert.ok(existsSync(file), `no baseline ${file}; run with RUU_WEB_UPDATE_BASELINE=1 to record one`);
  const base = decode(readFileSync(file));
  const c = compare(base, img, tolerance);
  if (c.diff / c.total > budget) {
    mkdirSync(artifacts, { recursive: true });
    writeFileSync(join(artifacts, `${name}-new.png`), encode(img));
    writeFileSync(join(artifacts, `${name}-diff.png`), encode(diffImage(base, img, tolerance)));
    assert.fail(`${name}: ${c.diff} of ${c.total} pixels differ (max channel delta ${c.max}, box ${JSON.stringify(c.box)}); new image and diff in ${artifacts}`);
  }
}

export const name = 'pixel baselines';

export const tests = [
  {
    name: 'ui demo canvas matches its baseline',
    fn: async ({ page, build, artifacts }) => {
      await page.goto(build('examples/ui/ui_demo.ruu'));
      await page.waitForText('#status', 'exit code');
      await check(page, 'ui-demo-canvas', { selector: '#ui canvas', artifacts });
    },
  },
  {
    name: 'ui demo canvas after two taps matches its baseline',
    fn: async ({ page, build, artifacts }) => {
      await page.goto(build('examples/ui/ui_demo.ruu'));
      await page.waitForText('#status', 'exit code');
      await page.click('#ui canvas', { dx: -70, dy: 30 });
      await page.click('#ui canvas', { dx: 40, dy: -20 });
      await check(page, 'ui-demo-canvas-tapped', { selector: '#ui canvas', artifacts });
    },
  },
  {
    name: 'gfx_app framebuffer matches its baseline',
    fn: async ({ page, build, artifacts }) => {
      await page.goto(build('examples/gfx/gfx_app.ruu', { backend: 'wasm' }), { waitMs: 30000 });
      await page.waitFor("document.getElementById('screen').hidden === false", { timeout: 20000 });
      await check(page, 'gfx-app-frame', { selector: '#screen', tolerance: 0, budget: 0, artifacts });
    },
  },
  {
    name: 'gfx_app framebuffer after one +1 tap matches its baseline',
    fn: async ({ page, build, artifacts }) => {
      await page.goto(build('examples/gfx/gfx_app.ruu', { backend: 'wasm' }), { waitMs: 30000 });
      await page.waitFor("document.getElementById('screen').hidden === false", { timeout: 20000 });
      const box = await page.ev(`(() => { const c = document.getElementById('screen'); const r = c.getBoundingClientRect();
        return { left: r.left, top: r.top, w: r.width, h: r.height, cw: c.width, ch: c.height }; })()`);
      await page.clickAt(box.left + 42 * box.w / box.cw, box.top + 94 * box.h / box.ch);
      await page.ev('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      await check(page, 'gfx-app-frame-plus-one', { selector: '#screen', tolerance: 0, budget: 0, artifacts });
    },
  },
];
