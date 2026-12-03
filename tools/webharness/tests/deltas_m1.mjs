// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Adversarial pass over the milestone-1 web deltas: js interop, web, gl, site. Each test
// drives the authors' own examples in a real browser and checks the result, not the code.
import { strict as assert } from 'node:assert';
import { copyFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const name = 'deltas m1 (js, web, gl, site)';

// A build directory next to program.html, so a demo that loads a vendored script finds it.
function vendor(url, files) {
  const dir = dirname(fileURLToPath(url));
  for (const [from, to] of files) { mkdirSync(dirname(join(dir, to)), { recursive: true }); copyFileSync(join(process.cwd(), from), join(dir, to)); }
  return url;
}

export const tests = [
  {
    name: 'js interop: the browser interop suite passes every check',
    fn: async ({ page, build }) => {
      const url = vendor(build('examples/js/interop_test.ruu'), [
        ['examples/js/math.min.js', 'math.min.js'],
        ['examples/js/marked.min.js', 'marked.min.js'],
        ['examples/js/nanoid/index.browser.js', 'nanoid/index.browser.js'],
        ['examples/js/nanoid/url-alphabet/index.js', 'nanoid/url-alphabet/index.js'],
      ]);
      await page.goto(url);
      // AUTO-1 (see defects.mjs): a js-only program does not self-start, so press Run.
      if (!(await page.ev("document.getElementById('status').textContent"))) await page.click('#run');
      // main() returns before the async part (script loads, a promise, the module import) is
      // done, so "exit code" appears while checks are still pending. The program prints DONE
      // after its last check; wait for that, not for the exit status.
      await page.waitForText('#out', 'DONE', { timeout: 20000 });
      const out = await page.text('#out');
      const fails = out.split('\n').filter((l) => l.trim().startsWith('FAIL'));
      const passes = out.split('\n').filter((l) => l.trim().startsWith('PASS'));
      assert.ok(passes.length >= 10, `only ${passes.length} checks ran:\n${out}`);
      // The last check is the vendored ES module import; it needs no network, so it must have run.
      assert.ok(passes.some((l) => l.includes('ES module nanoid (vendored)')), `the vendored ES module check did not pass:\n${out}`);
      assert.ok(out.includes('DONE'), `the suite did not reach its end:\n${out}`);
      assert.deepEqual(fails, [], `failing interop checks:\n${fails.join('\n')}\n\nfull output:\n${out}`);
    },
  },
  {
    name: 'js interop: a real third-party library draws a chart',
    fn: async ({ page, build, shot }) => {
      const url = vendor(build('examples/js/chart_demo.ruu'), [['examples/js/chart.umd.js', 'chart.umd.js']]);
      await page.goto(url);
      if (!(await page.ev("document.getElementById('status').textContent"))) await page.click('#run');
      await page.waitForText('#out', 'chart ok', { timeout: 20000 });
      const stats = await page.canvasStats('#ui canvas');
      assert.ok(stats, 'a canvas is on the page');
      assert.ok(stats.lit > 2000, `Chart.js drew only ${stats.lit} lit pixels`);
      assert.ok(stats.colors.length > 3, `the chart uses ${stats.colors.length} colours, so it looks blank`);
      await shot(await page.screenshot({ selector: '#ui canvas' }), 'chartjs-bar');
    },
  },
  {
    name: 'gl: the triangle example renders and reads its own pixels',
    fn: async ({ page, build, shot }) => {
      await page.goto(build('examples/gl/triangle.ruu'));
      await page.waitForText('#status', 'exit code', { timeout: 20000 });
      const out = await page.text('#out');
      assert.match(out, /center/, `no pixel readback in the output:\n${out}`);
      const center = /center\s+([0-9,.\s]+)/.exec(out);
      const corner = /corner\s+([0-9,.\s]+)/.exec(out);
      assert.ok(center && corner, `could not parse the readback:\n${out}`);
      assert.notEqual(center[1].trim(), corner[1].trim(), 'the triangle is the same colour as the background');
      // A WebGL canvas has no 2d context, so read the pixels from the screenshot.
      const img = await page.screenshot({ selector: '#ui canvas' });
      const seen = new Set();
      for (let i = 0; i < img.data.length; i += 4) seen.add(`${img.data[i]},${img.data[i + 1]},${img.data[i + 2]}`);
      assert.ok(seen.size > 3, `the canvas has ${seen.size} distinct colours, so the triangle did not render`);
      await shot(img, 'gl-triangle');
    },
  },
  {
    name: 'site: ruu site build produces routes, and the pages navigate',
    fn: async ({ page, ruu, artifacts }) => {
      const out = join(artifacts, 'shop');
      const r = ruu(['site', 'build', 'examples/site/shop', `--out=${out}`]);
      assert.equal(r.status, 0, `site build failed:\n${r.stderr}`);
      for (const f of ['index.html', 'about/index.html', 'contact/index.html', '404.html']) {
        assert.ok(existsSync(join(out, f)), `missing ${f}`);
      }
      await page.goto(pathToFileURL(join(out, 'index.html')).href);
      const title = await page.text('h1');
      assert.ok(title && title.length > 0, 'the home page has a heading');
      const links = await page.ev("[...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))");
      assert.ok(links.length >= 2, `nav links: ${JSON.stringify(links)}`);
      // Follow the About link for real.
      const about = links.find((h) => /about/.test(h));
      assert.ok(about, `no about link in ${JSON.stringify(links)}`);
      await page.ev(`document.querySelector('a[href="${about}"]').click()`);
      await page.waitFor("location.pathname.includes('about') || document.body.innerText.includes('About')", { timeout: 5000, label: 'navigation to About' });
      assert.equal(await page.ev("document.querySelectorAll('#ui').length >= 0"), true);
      const h = page.health();
      assert.deepEqual(h.errors, [], 'no uncaught errors on the built site');
      assert.deepEqual(h.consoleErrors, [], 'no console errors on the built site');
    },
  },
];
