// examples/web/web_misc.ruu: hash router from file://, then (over http) WebSocket close/error,
// binary fetch/upload, observers, blob URL, shortcuts. Run: node tests/web/misc.e2e.mjs [shots]
import { launch } from './cdp.mjs';
import { startServer } from './server.mjs';
import { readFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'ruu-shots-'));
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(join(tmpdir(), 'ruu-misc-'));
execFileSync('node', [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/web/web_misc.ruu'), '--backend=js', '--target=html', `--out=${out}`], { stdio: 'pipe' });
const s = await startServer({ html: () => readFileSync(join(out, 'program.html'), 'utf8') });
const base = `http://127.0.0.1:${s.port}`;
const b = await launch();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name, extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const view = () => b.eval("document.getElementById('view').innerText");
const all = async (k) => (await b.eval("[...document.querySelectorAll('#log li')].map(l=>l.textContent)")).filter((l) => l.startsWith(k + '=')).map((l) => l.slice(k.length + 1));
const get = async (k) => (await all(k)).pop();
try {
  await b.send('Browser.grantPermissions', { permissions: [], origin: base });
  // ---- hash router straight from file:// (no server)
  await b.goto('file://' + join(out, 'program.html'));
  await b.waitFor("document.getElementById('view')?.innerText === 'home'");
  ok('hash router: empty hash is /', true);
  await b.eval("location.hash = '#/item/42?q=hi%20there'");
  await b.waitFor("document.getElementById('view').innerText.startsWith('item')");
  ok('hash router: :id and query', (await view()) === 'item 42 q=hi there', await view());
  await b.eval("location.hash = '#/files/a/b/c.txt'");
  await b.waitFor("document.getElementById('view').innerText.startsWith('files')");
  ok('hash router: wildcard rest', (await view()) === 'files a/b/c.txt', await view());
  await b.eval("location.hash = '#/nope'");
  await b.waitFor("document.getElementById('view').innerText.startsWith('missing')");
  ok('hash router: not_found', (await view()) === 'missing /nope', await view());
  await b.eval('history.back()');
  await b.waitFor("document.getElementById('view').innerText.startsWith('files')");
  ok('hash router: back button', true);
  ok('mutation observer saw the text changes', (await all('mutation')).length >= 3, JSON.stringify(await all('mutation')));
  ok('file:// page: ws block skipped, no errors', !(await b.eval("document.getElementById('out').innerText.includes('error')")));

  // ---- over http
  await b.goto(base + '/');
  await b.waitFor("[...document.querySelectorAll('#log li')].some(l=>l.textContent==='ready=1')");
  await sleep(1200);
  ok('ws.send before open returns false', (await get('ws.send_early')) === 'false');
  ok('ws open state 1', (await get('ws.open')) === '1');
  ok('ws server close seen with code and reason', (await get('ws.close')) === '1000 bye state=3', await get('ws.close'));
  ok('ws send after close returns false', (await get('ws.send_closed')) === 'false');
  ok('ws error on unreachable server', (await get('ws.error')) === '1' && (await get('ws.bad_close')) === '1');
  ok('ws client close reports 1000', (await get('ws.client_close')) === '1000 ', JSON.stringify(await get('ws.client_close')));
  ok('binary fetch: 256 bytes, first four preserved', (await get('bin')) === '256 fafbfcfd ct=application/octet-stream', await get('bin'));
  ok('binary upload: raw bytes arrived', (await get('upload')) === '6 000102fdfeff', await get('upload'));
  ok('blob url', (await get('blob_url')) === 'blob');
  ok('resize observer reported initial size', /^\d+x30$/.test((await all('resize'))[0] ?? ''), JSON.stringify(await all('resize')));
  ok('intersection: far element initially hidden', (await all('visible'))[0] === 'false', JSON.stringify(await all('visible')));
  await b.eval("document.getElementById('far').scrollIntoView()");
  await sleep(300);
  ok('intersection: visible after scroll', (await all('visible')).includes('true'), JSON.stringify(await all('visible')));
  await b.eval("document.getElementById('target').firstElementChild.style.height = '55px'");
  await sleep(200);
  ok('resize observer sees the change', (await all('resize')).some((r) => r.endsWith('x55')), JSON.stringify(await all('resize')));
  // shortcuts with real key events
  await b.key('k', { code: 'KeyK', modifiers: 2, vk: 75 });
  await b.key('k', { code: 'KeyK', vk: 75 });
  await b.key('Escape', { code: 'Escape', vk: 27 });
  await b.key('?', { code: 'Slash', modifiers: 8, vk: 191 });
  const sc = await all('shortcut');
  ok('shortcuts: mod+k (ctrl), escape, shift+?, and plain k ignored', JSON.stringify(sc) === JSON.stringify(['mod+k', 'escape', 'shift+?']), JSON.stringify(sc));
  ok('no console exceptions', !b.logs.some((l) => l.startsWith('exception')), JSON.stringify(b.logs));
} catch (e) { fail++; console.log('FAIL exception', e.message); console.log(b.logs); }
console.log(`\n${pass} passed, ${fail} failed`);
b.close(); s.close();
process.exit(fail ? 1 : 0);
