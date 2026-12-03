// End-to-end check of `ruu site build` in headless Chrome: builds examples/site/shop, serves it
// from a tiny static server (404.html for unknown paths, like most static hosts) and drives it.
// Run: node tests/site_e2e.mjs [outdir-for-screenshots]
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { withPage, sleep } from './chrome_driver.mjs';

const shots = process.argv[2] ?? '/tmp/site-shots';
mkdirSync(shots, { recursive: true });
const dist = '/tmp/site-e2e-dist';
const b = spawnSync('node', ['bin/ruu.js', 'site', 'build', 'examples/site/shop', `--out=${dist}`], { encoding: 'utf8' });
if (b.status !== 0) { console.error(b.stdout, b.stderr); process.exit(1); }
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const srv = createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  let f = join(dist, p);
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  let code = 200;
  if (!existsSync(f)) { f = join(dist, '404.html'); code = 404; }
  res.writeHead(code, { 'content-type': types[extname(f)] ?? 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };

await withPage(base + '/', async (pg) => {
  const ev = pg.ev;
  await sleep(500);
  ok((await ev('document.documentElement.dataset.ready')) === '1', 'program started');
  ok((await pg.text('h1')).includes('Everything is written in Ruu'), 'home renders');
  ok((await pg.text('.badge')) === 'Cart: $0', 'cart starts at 0');
  await pg.shot(`${shots}/1-home-desktop.png`);
  await pg.tap('.ruu-card button'); await pg.tap('.ruu-card button'); await sleep(100);
  ok((await pg.text('.badge')) === 'Cart: $24', 'two taps on Notebook: Cart: $24 (got ' + (await pg.text('.badge')) + ')');
  await pg.tap('a[href="about/"]'); await sleep(150);
  ok((await ev('location.pathname')) === '/about/', 'nav click pushes /about/ without reload');
  ok((await pg.text('main h1')) === 'About', 'about page rendered');
  ok((await pg.text('.badge')) === 'Cart: $24', 'shared state survives the route change');
  ok((await ev("document.querySelector('nav a.active').textContent")) === 'About', 'active nav link');
  ok((await ev('document.title')) === 'About - Ruu Shop', 'title follows route');
  await pg.shot(`${shots}/2-about-desktop.png`);
  await pg.tap('a[href="contact/"]'); await sleep(150);
  await pg.tap('button[type=submit]'); await sleep(100);
  ok((await ev("document.querySelector('form p').textContent")) === 'Please tell us your name.', 'validation: name required');
  await pg.type('form input[type=text]', 'Mona'); await sleep(100);
  await pg.tap('button[type=submit]'); await sleep(100);
  ok((await ev("document.querySelector('form p').textContent")) === 'Please accept the terms.', 'validation: terms');
  await pg.tap('input[type=checkbox]'); await sleep(50);
  await pg.type('textarea', 'Where is my order?'); await sleep(100);
  await ev("(() => { const s = document.querySelector('select'); s.value = 'Support'; s.dispatchEvent(new Event('change')); })()"); await sleep(50);
  await pg.shot(`${shots}/3-form-filled.png`);
  await pg.tap('button[type=submit]'); await sleep(150);
  ok((await pg.text('h3:last-of-type')).includes('Messages sent: 1') || (await ev("[...document.querySelectorAll('h3')].map(h=>h.textContent).join('|')")).includes('Messages sent: 1'), 'form submit adds a message');
  ok((await ev("document.body.innerText")).includes('#1: Mona (Support): Where is my order?'), 'message list shows the entry');
  ok((await ev("document.querySelector('textarea').value")) === '', 'textarea cleared by state');
  ok((await ev("document.querySelector('form').getAttribute('action')")) === null && (await ev('location.pathname')) === '/contact/', 'submit did not reload the page');
  await pg.shot(`${shots}/4-form-sent.png`);
  await ev('history.back()'); await sleep(200);
  ok((await ev('location.pathname')) === '/about/' && (await pg.text('main h1')) === 'About', 'browser back works');
  ok((await pg.text('.badge')) === 'Cart: $24', 'state still there after back');
  await ev("location.href = '/contact/'"); await sleep(900);
  ok((await ev("document.querySelector('form input[type=text]').value")) === 'Mona', 'full reload of /contact/: name restored from local storage');
  ok((await pg.text('.badge')) === 'Cart: $0', 'full reload resets non-persisted state (cart)');
}, { width: 1100, height: 760 });

// A fresh page load of a deep route: prerendered HTML first, name restored from storage.
const raw = await (await fetch(base + '/contact/')).text();
ok(raw.includes('<h1>Contact</h1>') && raw.includes('<title>Contact - Ruu Shop</title>'), 'raw HTML of /contact/ already has content and title (no script needed)');
await withPage(base + '/contact/', async (pg) => {
  await sleep(500);
  ok(pg.errors.length === 0, 'no page errors on /contact/ load: ' + JSON.stringify(pg.errors));
}, { width: 1100, height: 760 });
await withPage(base + '/product/42', async (pg) => {
  await sleep(500);
  ok((await pg.text('main h1')) === 'Product 42', 'unknown-to-prerender route /product/42 served via 404.html still resolves in the browser (param)');
  await pg.shot(`${shots}/5-product-param.png`);
}, { width: 1100, height: 760 });
await withPage(base + '/nope', async (pg) => {
  await sleep(500);
  ok((await pg.text('main h1')).includes('404'), 'not-found page for a bad route');
}, { width: 390, height: 800 });
await withPage(base + '/', async (pg) => {
  await sleep(500);
  await pg.shot(`${shots}/6-home-mobile.png`);
  ok((await pg.ev('document.documentElement.scrollWidth <= window.innerWidth')), 'mobile: no horizontal overflow');
}, { width: 390, height: 800 });
srv.close();
console.log(`${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
