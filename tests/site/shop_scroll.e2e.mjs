// examples/site/shop is longer than a phone screen, and the number this asserts is NOT scrollHeight:
// a page shorter than the screen and a page that refuses to scroll both report document height equal
// to the viewport, so the two read the same and mean opposite things. What is asserted here is that a
// finger reaches the last card: the page is taller than 320x568, a touch drag moves it, the drag runs
// to the end of the scrollable range, and the last product card sits fully inside the viewport there.
// Run: node tests/site/shop_scroll.e2e.mjs [shots]      RUU_SITE_WASM=1 builds the site with --wasm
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
const out = mkdtempSync(join(tmpdir(), 'ruu-shop-scroll-'));
execFileSync('node', [join(root, 'bin/ruu.js'), 'site', 'build', join(root, 'examples/site/shop'), `--out=${out}`, ...(process.env.RUU_SITE_WASM ? ['--wasm'] : [])], { stdio: 'pipe' });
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
const W = 320, H = 568;
const b = await launch();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name, extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 3, mobile: true });
await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
const metrics = () => b.eval('({docH:document.scrollingElement.scrollHeight, docW:document.scrollingElement.scrollWidth,'
  + 'innerH:innerHeight, innerW:innerWidth, scrollY:window.scrollY})');
// a finger: touchStart, a stream of touchMoves, touchEnd. Input.dispatchTouchEvent, not a wheel.
const finger = async (fromY, toY, steps = 14) => {
  const x = Math.round(W / 2);
  await b.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: fromY, radiusX: 8, radiusY: 8, force: 1, id: 1 }] });
  for (let i = 1; i <= steps; i++) {
    await b.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: Math.round(fromY + (toY - fromY) * i / steps), radiusX: 8, radiusY: 8, force: 1, id: 1 }] });
    await sleep(8);
  }
  await b.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(250);
};
try {
  await b.goto(base + '/');
  await b.waitFor("document.querySelectorAll('main .ruu-card').length >= 4");
  await b.eval("window.__touch = 0; addEventListener('touchstart', () => { window.__touch++; }, { passive: true })");
  const m0 = await metrics();
  ok('the page is taller than a 320x568 screen', m0.docH > H + 100, `docH ${m0.docH}`);
  ok('the viewport is 320x568', m0.innerW === W && m0.innerH === H, `${m0.innerW}x${m0.innerH}`);
  ok('the page starts at the top', m0.scrollY === 0, `scrollY ${m0.scrollY}`);
  await b.screenshot(join(shots, 'shop-scroll-1-top.png'));

  await finger(Math.round(H * 0.85), Math.round(H * 0.15));
  const m1 = await metrics();
  ok('a touch drag arrived as touch events', (await b.eval('window.__touch')) > 0, `touchstart ${await b.eval('window.__touch')}`);
  ok('a touch drag scrolls the page', m1.scrollY > 0, `scrollY ${m1.scrollY}`);

  for (let i = 0; i < 8; i++) {
    const before = (await metrics()).scrollY;
    await finger(Math.round(H * 0.85), Math.round(H * 0.15));
    if ((await metrics()).scrollY === before) break;
  }
  const m2 = await metrics();
  // the range has to exist before reaching its end means anything: scrollY 0 === maxScroll 0 on a
  // page that cannot scroll, which is the number that reads the same and means the opposite.
  ok('the drags reach the end of a range that exists', m2.docH - m2.innerH > 0 && m2.scrollY === m2.docH - m2.innerH, `scrollY ${m2.scrollY} of ${m2.docH - m2.innerH}`);
  const last = await b.eval("(()=>{const cs=[...document.querySelectorAll('main .ruu-card')];const e=cs[cs.length-1];const r=e.getBoundingClientRect();"
    + "return {name:e.querySelector('h3')?.textContent, top:Math.round(r.top), bottom:Math.round(r.bottom), cards:cs.length}})()");
  ok('the last card is fully inside the viewport at the bottom', last.top >= -1 && last.bottom <= H + 1, `top ${last.top} bottom ${last.bottom}`);
  ok('the last card is the last product, Backpack', last.name === 'Backpack', String(last.name));
  ok('nothing is wider than the screen', m2.docW === m2.innerW, `docW ${m2.docW} innerW ${m2.innerW}`);
  await b.screenshot(join(shots, 'shop-scroll-2-bottom.png'));
} catch (e) {
  fail++; console.log('FAIL ', 'run', e.message);
}
await b.close?.();
front.close();
console.log(`\n${pass} passed, ${fail} failed   (shots: ${shots})`);
process.exit(fail ? 1 : 0);
