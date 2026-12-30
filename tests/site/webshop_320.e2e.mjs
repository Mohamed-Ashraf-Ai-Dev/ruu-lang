// THE SHOP HEADER ON A 320 PX PHONE. The bug this guards is not a scroll position: at the full size
// the brand, the two links, the cart badge and the theme button need 329 px, so a 320 viewport came
// out 329 wide and the browser drew the whole page at 0.973 with the theme button cut at the edge.
//
// So the two numbers asserted are the ones the bug moves: the document is not wider than the viewport,
// and the header's rightmost control ends inside the viewport. Nothing here needs the catalog - the
// product list arrives from /api/products and this test never asks for it, which is why it measures
// the header on a page whose catalog has not loaded yet.
//
// Run: node tests/site/webshop_320.e2e.mjs [shots]      RUU_SITE_WASM=1 builds the site with --wasm
import { launch } from '../web/cdp.mjs';
import { createServer } from 'node:http';
import { existsSync, statSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'ruu-shots-'));
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(join(tmpdir(), 'ruu-webshop-320-'));
execFileSync('node', [join(root, 'bin/ruu.js'), 'site', 'build', join(root, 'examples/site/webshop'), `--out=${out}`, ...(process.env.RUU_SITE_WASM ? ['--wasm'] : [])], { stdio: 'pipe' });
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json' };
const front = createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  let f = join(out, p);
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404); res.end('no'); return; }
  res.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => front.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${front.address().port}`;
const W = 320, H = 568;
const b = await launch();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name, extra); } };
await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 3, mobile: true });
try {
  await b.goto(base + '/');
  await b.waitFor("document.querySelector('header') !== null");
  const m = await b.eval('({docW:document.scrollingElement.scrollWidth, innerW:innerWidth,'
    + ' headerRight:(()=>{const h=document.querySelector("header");if(!h)return null;'
    + 'const kids=[...h.querySelectorAll("*")].filter(e=>e.getBoundingClientRect().width>0);'
    + 'const r=kids.map(e=>e.getBoundingClientRect().right);return Math.round(Math.max(...r));})(),'
    + ' headerH:Math.round(document.querySelector("header").getBoundingClientRect().height)})');
  // THE TWO NUMBERS THE BUG MOVES. innerW is asserted against the width that was ASKED FOR, not
  // against docW: a page that is 329 wide in a 320 viewport reports innerW 329 and docW 329, so
  // docW === innerW is true on the broken tree and reads as a pass. The header's right edge is
  // asserted against 320 for the same reason - it is where the theme button was being cut off.
  ok('the viewport is the 320 px that was asked for', m.innerW === W, `innerW ${m.innerW}`);
  ok('the header ends inside the screen, not past it', m.headerRight !== null && m.headerRight <= W, `header right edge ${m.headerRight} of ${W}`);
  ok('nothing is wider than the screen', m.docW === W, `docW ${m.docW} of ${W}`);
  await b.screenshot(join(shots, 'webshop-320.png'));
} catch (e) {
  fail++; console.log('FAIL ', 'run', e.message);
}
await b.close?.();
front.close();
console.log(`\n${pass} passed, ${fail} failed   (shots: ${shots})`);
process.exit(fail ? 1 : 0);
