// examples/site/webshop (the ui-library version of examples/web/shop.ruu) end to end in headless Chrome,
// adapted from tests/web/shop.e2e.mjs: same 35 checks, differences marked ADAPTED.
// Run: node tests/site/webshop.e2e.mjs [shots]
import { launch } from '../web/cdp.mjs';
import { startServer } from '../web/server.mjs';
import { createServer, request as httpRequest } from 'node:http';
import { existsSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { readFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'ruu-shots-'));
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(join(tmpdir(), 'ruu-shop-'));
// ADAPTED: a site build (many files) instead of one program.html, served like a static host
// (real files, 404.html with status 404 for other paths); /api and /ws go to the test server.
execFileSync('node', [join(root, 'bin/ruu.js'), 'site', 'build', join(root, 'examples/site/webshop'), `--out=${out}`, ...(process.env.RUU_SITE_WASM ? ['--wasm'] : [])], { stdio: 'pipe' });
const s = await startServer({ html: () => 'unused' });
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const front = createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p.startsWith('/api/') || p === '/ws') {
    const up = httpRequest({ host: '127.0.0.1', port: s.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => req.socket.destroy());
    req.pipe(up);
    return;
  }
  let f = join(out, p);
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  let code = 200;
  if (!existsSync(f)) { f = join(out, '404.html'); code = 404; }
  res.writeHead(code, { 'content-type': types[extname(f)] ?? 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => front.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${front.address().port}`;
const b = await launch();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name, extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (sel) => b.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? null`);
const count = (sel) => b.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
const orderPosts = () => s.seen.filter((r) => r.method === 'POST' && r.path === '/api/orders');
const fill = async (sel, v) => { await b.eval(`document.querySelector(${JSON.stringify(sel)}).value = ''`); await b.click(sel); await b.type(v); };
try {
  await b.goto(base + '/');
  await b.waitFor("document.querySelectorAll('#grid .card').length === 4");
  ok('catalog shows 4 products', true);
  ok('badge starts at 0', (await text('#badge')) === '0');
  ok('light theme by default', !(await b.eval("document.body.classList.contains('dark')")));
  await b.screenshot(join(shots, 'shop-1-catalog.png'));

  // search with debounce and URL sync
  const h0 = await b.eval('history.length');
  await b.click('#search'); await b.type('mug');
  await sleep(50);
  ok('debounce: grid not yet filtered right after typing', (await count('#grid .card')) === 4);
  await b.waitFor("document.querySelectorAll('#grid .card').length === 1");
  ok('search narrows to the mug', (await text('#grid .card a')) === 'Ruu Mug');
  ok('url updated without a new history entry', (await b.eval('location.search')) === '?q=mug' && (await b.eval('history.length')) === h0);
  await b.goto(base + '/?q=mug');
  await b.waitFor("document.querySelectorAll('#grid .card').length === 1");
  ok('?q= prefilled on reload', (await b.eval("document.getElementById('search').value")) === 'mug');
  await b.eval("document.getElementById('search').value=''; document.getElementById('search').blur()");
  await b.goto(base + '/');
  await b.waitFor("document.querySelectorAll('#grid .card').length === 4");
  await b.eval('document.activeElement.blur()');
  await b.key('/', { code: 'Slash', vk: 191, text: '/' });
  ok('"/" shortcut focuses search', (await b.eval("document.activeElement.id")) === 'search');
  await b.eval("document.getElementById('search').value='zzz'; document.getElementById('search').dispatchEvent(new Event('input',{bubbles:true}))");
  await b.waitFor("document.getElementById('status').innerText.startsWith('Nothing matches')");
  ok('empty result message', (await text('#status')) === 'Nothing matches "zzz"');

  // cart
  await b.goto(base + '/');
  await b.waitFor("document.querySelectorAll('#grid .card').length === 4");
  await b.click('[data-add="1"]'); await b.click('[data-add="1"]');
  ok('badge counts adds', (await text('#badge')) === '2');
  await b.click('#grid .card:nth-child(3) a');
  await b.waitFor("document.querySelector('#product h1')");
  ok('product route: no page load, title changed', (await text('#product h1')) === 'Sticker Pack' && (await b.eval('document.title')) === 'Sticker Pack - Ruu Shop' && (await b.eval('location.pathname')) === '/product/3/');
  await b.screenshot(join(shots, 'shop-2-product.png'));
  await b.click('#add');
  ok('badge 3 after product page add', (await text('#badge')) === '3');
  ok('cart persisted in localStorage', (await b.eval("localStorage.getItem('cart')")) === '1:2,3:1');
  await b.click('header a[href="cart/"]');
  await b.waitFor("document.getElementById('total')");
  ok('cart total $30.00', (await text('#total')) === 'Total $30.00', await text('#total'));
  await b.click('[data-minus="1"]');
  await b.waitFor("document.getElementById('total')?.innerText === 'Total $17.50'");
  ok('minus lowers qty and total, badge 2', (await text('#badge')) === '2');
  await b.click('[data-minus="1"]'); // removes the mug
  await b.waitFor("document.getElementById('total')?.innerText === 'Total $5.00'");
  await b.eval("document.querySelector('.row .alt').click()"); // minus on sticker -> empty
  await b.waitFor("document.getElementById('cart').innerText.includes('empty')");
  ok('empty cart message', true);
  await b.goto(base + '/');
  await b.waitFor("document.querySelectorAll('#grid .card').length === 4");
  await b.click('[data-add="1"]'); await b.click('[data-add="1"]'); await b.click('[data-add="3"]');
  await b.goto(base + '/cart');
  await b.waitFor("document.getElementById('total')?.innerText === 'Total $30.00'");
  await b.screenshot(join(shots, 'shop-3-cart.png'));

  // checkout validation
  await b.click('a.btn');
  await b.waitFor("document.getElementById('checkout')");
  await b.click('#checkout button[type=submit]');
  await sleep(150);
  ok('client validation shows all three errors', (await text('#m-name')) === 'Name is required' && (await text('#m-email')) === 'Email looks wrong' && (await text('#m-zip')) === 'ZIP must be 5 digits');
  ok('invalid fields marked', (await count('#checkout input.bad')) === 3);
  ok('nothing sent to server', orderPosts().length === 0);
  await b.screenshot(join(shots, 'shop-4-errors.png'));
  await fill('#f-name', 'Ann Lee'); await fill('#f-email', 'ann@example.com'); await fill('#f-zip', '00000');
  await b.click('#checkout button[type=submit]');
  await b.waitFor("document.getElementById('m-zip').innerText.includes('deliver')");
  ok('server-side error shown on the field', (await text('#m-zip')) === 'We do not deliver to 00000' && orderPosts().length === 1);
  ok('fixed fields cleared their errors', (await text('#m-name')) === '' && (await count('#checkout input.bad')) === 1);
  await fill('#f-zip', '12345');
  await b.click('#checkout button[type=submit]');
  await b.waitFor("document.getElementById('order')?.innerText.includes('Thank you')");
  ok('order page', (await text('#order h1')) === 'Thank you, Ann Lee!' && (await text('#order p')) === 'Order #100 for $30.00.', await text('#order'));
  const last = JSON.parse(orderPosts().pop().body);
  ok('server received JSON order with items', last.zip === '12345' && JSON.stringify(last.items) === '[{"id":1,"qty":2},{"id":3,"qty":1}]', JSON.stringify(last));
  ok('cart cleared, badge 0, name remembered', (await text('#badge')) === '0' && (await b.eval("localStorage.getItem('cart')")) === null && (await b.eval("localStorage.getItem('name')")) === 'Ann Lee');
  await b.screenshot(join(shots, 'shop-5-order.png'));

  // theme
  await b.click('#theme');
  ok('theme button -> dark + stored', (await b.eval("document.body.classList.contains('dark')")) && (await b.eval("localStorage.getItem('theme')")) === 'dark');
  await b.screenshot(join(shots, 'shop-6-dark.png'));
  await b.goto(base + '/');
  await b.waitFor("document.querySelectorAll('#grid .card').length === 4");
  ok('dark choice survives reload', await b.eval("document.body.classList.contains('dark')"));
  await b.key('T', { code: 'KeyT', modifiers: 8, vk: 84, text: 'T' });
  ok('shift+t shortcut toggles back', !(await b.eval("document.body.classList.contains('dark')")) && (await b.eval("localStorage.getItem('theme')")) === 'light');
  await b.eval("localStorage.removeItem('theme')");
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await sleep(200);
  ok('follows the system setting when no choice is stored', await b.eval("document.body.classList.contains('dark')"));
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await sleep(200);
  ok('and follows it back', !(await b.eval("document.body.classList.contains('dark')")));

  // routes
  await b.goto(base + '/product/99');
  await b.waitFor("document.querySelector('#product.msg')");
  ok('unknown product shows message', (await text('#product')) === 'No such product');
  await b.goto(base + '/nowhere');
  await b.waitFor("document.querySelector('#page h1')");
  ok('unknown route', (await text('#page h1')) === 'Page not found: /nowhere');

  // network failure during checkout
  await b.goto(base + '/');
  await b.waitFor("document.querySelectorAll('#grid .card').length === 4");
  await b.click('[data-add="2"]');
  await b.click('header a[href="cart/"]');
  await b.waitFor("document.getElementById('total')");
  await b.click('a.btn');
  await b.waitFor("document.getElementById('checkout')");
  ok('name and email prefilled from the last order', (await b.eval("document.getElementById('f-name').value")) === 'Ann Lee');
  await fill('#f-zip', '54321');
  s.server.closeAllConnections(); s.close();
  await b.click('#checkout button[type=submit]');
  await b.waitFor("document.getElementById('form-status').innerText.length > 0");
  ok('network failure reported, button usable again', (await text('#form-status')).startsWith('Network problem (web::network)') && !(await b.eval("document.querySelector('#checkout button').disabled")), await text('#form-status'));
  ok(process.env.RUU_SITE_WASM ? 'program runs from app.wasm' : 'program runs from app.mjs', (await b.eval("performance.getEntriesByType('resource').some((e) => e.name.endsWith('app.wasm'))")) === !!process.env.RUU_SITE_WASM);
  // ADAPTED: a site has no #out box; program errors go to the console as console.error
  ok('no program errors', !b.logs.some((l) => l.startsWith('error:')), JSON.stringify(b.logs));
  ok('no console exceptions', !b.logs.some((l) => l.startsWith('exception')), JSON.stringify(b.logs));
} catch (e) { fail++; console.log('FAIL exception', e.message); console.log(b.logs); await b.screenshot(join(shots, 'shop-failure.png')).catch(() => {}); }
console.log(`\n${pass} passed, ${fail} failed. screenshots: ${shots}`);
b.close(); try { s.close(); } catch {} front.close(); front.closeAllConnections?.();
process.exit(fail ? 1 : 0);
