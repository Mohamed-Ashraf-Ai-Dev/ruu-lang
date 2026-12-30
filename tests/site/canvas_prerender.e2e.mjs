// RATIO-GAP: this e2e pins deviceScaleFactor 3 at every viewport and asserts the canvas backing store is the viewport times 3, so it proves the scaled path and never 1x or 2x.
// A BUILT CANVAS SITE SHIPS NO PRERENDERED CANVAS, AND THE PAGE IT OPENS IS ONE CANVAS.
//
// What this pins: the prerender DOM has no drawing context, so a canvas node in it can only ever be
// blank. Shipping one put an empty box above the runtime's own canvas (the built page opened on 800
// px of nothing with the app below the fold, document 1604 tall at a 320x800 viewport) and made the
// app's querySelector('canvas') size the wrong element. Two claims, both measured here: the built
// HTML carries no canvas element at all, and the page it serves has exactly one canvas - the one the
// runtime created - sized to the viewport, with a document no taller than the screen.
//
// The viewport is set through the DevTools protocol because headless Chrome's --window-size refuses
// to go below 500 wide, and 320 is one of the two widths the defect was measured at.
//
// Run: node tests/site/canvas_prerender.e2e.mjs [shots]
import { launch } from '../web/cdp.mjs';
import { createServer } from 'node:http';
import { existsSync, statSync, readFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'ruu-shots-'));
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(join(tmpdir(), 'ruu-canvas-prerender-'));
execFileSync('node', [join(root, 'bin/ruu.js'), 'site', 'build', join(root, 'examples/site/qaema'), `--out=${out}`, ...(process.env.RUU_SITE_WASM ? ['--wasm'] : [])], { stdio: 'pipe' });

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json' };
const front = createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  let f = join(out, p);
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  let code = 200;
  if (!existsSync(f)) { f = join(out, '404.html'); code = 404; }
  res.writeHead(code, { 'content-type': types[extname(f)] ?? 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => front.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${front.address().port}`;

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name, extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// claim one, on the file the build wrote
const html = readFileSync(join(out, 'index.html'), 'utf8');
ok('the built HTML carries no canvas element', !/<canvas\b/i.test(html), (html.match(/<canvas[^>]*>/i) ?? [''])[0]);
ok('the built HTML still carries the mount point the runtime fills', /<div id="ui">/.test(html));

const b = await launch();
try {
  for (const [w, h] of [[320, 800], [360, 800]]) {
    await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 3, mobile: true });
    await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await b.goto(base + '/');
    // wait for the runtime to have drawn SOMETHING, then count: waiting for exactly one canvas would
    // turn the defect this test exists for into a timeout instead of a number
    await b.waitFor('document.querySelectorAll("canvas").length >= 1 && document.querySelector("canvas").width > 0', 15000);
    await sleep(600);
    const m = await b.eval(`(() => {
      const cs = [...document.querySelectorAll('canvas')];
      const vis = cs.filter((c) => { const r = c.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; });
      const c = cs[0]; const r = c.getBoundingClientRect();
      return { canvases: cs.length, visible: vis.length, insideUi: document.querySelectorAll('#ui canvas').length,
        backing: [c.width, c.height], css: [Math.round(r.width), Math.round(r.height)],
        docH: document.scrollingElement.scrollHeight, innerH: innerHeight, innerW: innerWidth };
    })()`);
    ok(`one canvas element at ${w}x${h}`, m.canvases === 1, `canvases ${m.canvases}`);
    ok(`one VISIBLE canvas at ${w}x${h}`, m.visible === 1, `visible ${m.visible}`);
    ok(`the canvas is the runtime's, inside #ui, at ${w}x${h}`, m.insideUi === 1, `inside #ui ${m.insideUi}`);
    ok(`the canvas is sized to the viewport at ${w}x${h}`, m.css[0] === w && m.css[1] === h, `css ${m.css.join('x')} for ${w}x${h}`);
    ok(`the backing store is the viewport at DPR 3 at ${w}x${h}`, m.backing[0] === w * 3 && m.backing[1] === h * 3, `backing ${m.backing.join('x')}`);
    ok(`the document is no taller than the screen at ${w}x${h}`, m.docH === m.innerH, `docH ${m.docH} innerH ${m.innerH}`);
    await b.screenshot(join(shots, `canvas-prerender-${w}x${h}.png`));
  }
} catch (e) {
  fail++; console.log('FAIL ', 'run', e.message);
}
await b.close?.();
front.close();
console.log(`\n${pass} passed, ${fail} failed   (shots: ${shots})`);
process.exit(fail ? 1 : 0);
