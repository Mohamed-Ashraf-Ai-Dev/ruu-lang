// End-to-end check of examples/web/notes.ruu in headless Chrome against the local test server.
// Run: node tests/web/notes.e2e.mjs [outdir for screenshots]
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
const out = mkdtempSync(join(tmpdir(), 'ruu-notes-'));
execFileSync('node', [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/web/notes.ruu'), '--backend=js', '--target=html', `--out=${out}`], { stdio: 'pipe' });
const s = await startServer({ html: () => readFileSync(join(out, 'program.html'), 'utf8') });
const base = `http://127.0.0.1:${s.port}`;
const b = await launch();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name, extra); } };
const text = (sel) => b.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? null`);
try {
  await b.goto(base + '/');
  await b.waitFor("document.querySelector('#list li a')");
  ok('home lists the seeded note', (await text('#list')) === 'First note');
  await b.eval('window.__marker = 42');
  await b.screenshot(join(shots, '1-home.png'));

  // form: real keystrokes into the title, then the body
  await b.click('input[name=title]'); await b.type('Hello Ruu');
  await b.click('textarea[name=body]'); await b.type('written by a test <b>not bold</b>');
  ok('draft saved to localStorage while typing', (await b.eval("localStorage.getItem('draft_title')")) === 'Hello Ruu');
  await b.goto(base + '/');
  await b.waitFor("document.querySelector('#list li a')");
  ok('draft restored after reload', (await b.eval("document.querySelector('input[name=title]').value")) === 'Hello Ruu');
  await b.eval('window.__marker = 42');
  await b.screenshot(join(shots, '2-draft-restored.png'));

  // submit with the real button: fetch POST with JSON
  await b.click('button[type=submit]');
  await b.waitFor("document.getElementById('status').innerText.startsWith('saved')");
  ok('status says saved (HTTP 201)', (await text('#status')) === 'saved (HTTP 201)');
  const post = s.seen.filter((r) => r.method === 'POST' && r.path === '/api/notes').pop();
  ok('server got JSON content-type', post && post.type === 'application/json', post && post.type);
  ok('server got the form fields as JSON', post && JSON.stringify(JSON.parse(post.body)) === JSON.stringify({ title: 'Hello Ruu', body: 'written by a test <b>not bold</b>' }), post && post.body);
  await b.waitFor("document.querySelectorAll('#list li').length === 2");
  ok('list now has 2 notes', true);
  ok('draft cleared from storage after save', (await b.eval("localStorage.getItem('draft_title')")) === null);
  ok('form was reset', (await b.eval("document.querySelector('input[name=title]').value")) === '');
  await b.screenshot(join(shots, '3-saved.png'));

  // routing: click a link, no page load
  const hist0 = await b.eval('history.length');
  await b.click('#list li:nth-child(2) a');
  await b.waitFor("document.getElementById('detail') && document.querySelector('#detail h2')");
  ok('route /notes/2 without a page load', (await b.eval('location.pathname')) === '/notes/2' && (await b.eval('window.__marker')) === 42);
  ok('history grew by one', (await b.eval('history.length')) === hist0 + 1);
  ok('detail shows title', (await text('#detail h2')) === 'Hello Ruu');
  ok('body text is text, not markup', (await text('#detail p')) === 'written by a test <b>not bold</b>' && (await b.eval("document.querySelector('#detail b')")) === null);
  ok('response header readable', (await text('#detail small')) === 'served-by header: ruu-test');
  await b.screenshot(join(shots, '4-detail.png'));
  await b.eval('history.back()');
  await b.waitFor("document.getElementById('note-form')");
  ok('back button returns to /', (await b.eval('location.pathname')) === '/' && (await b.eval('window.__marker')) === 42);
  await b.eval('history.forward()');
  await b.waitFor("document.querySelector('#detail h2')");
  ok('forward button returns to the note', (await b.eval('location.pathname')) === '/notes/2');

  // 404 route param and unknown route
  await b.goto(base + '/notes/99');
  await b.waitFor("document.querySelector('#detail')?.innerText.includes('404')");
  ok('missing note shows 404', (await text('#detail')) === 'No note 99 (HTTP 404)');
  await b.goto(base + '/nowhere/at/all');
  await b.waitFor("document.querySelector('#page h1')");
  ok('unknown route uses not_found', (await text('#page h1')) === '404 /nowhere/at/all');
  await b.goto(base + '/notes/2');
  await b.waitFor("document.querySelector('#detail h2')");
  ok('deep link loads directly', (await text('#detail h2')) === 'Hello Ruu');

  // sessionStorage + sanitizer + query
  await b.goto(base + '/about?x=1');
  await b.waitFor("document.getElementById('html-demo')");
  ok('router passes query, path param', (await b.eval("document.querySelector('#page').innerText")).includes('path: /about') && (await b.eval("document.querySelector('#page').innerText")).includes('query: ?x=1'));
  const html = await b.eval("document.getElementById('html-demo').innerHTML");
  ok('sanitizer keeps <b> and <i>', html.includes('<b>bold</b>') && html.includes('<i>italic</i>'), html);
  ok('sanitizer removed script, onerror, javascript:', !/script|onerror|javascript:/i.test(html) && (await b.eval('window.pwned')) === undefined, html);
  ok('sanitizer kept the good link', html.includes('href="/ok"'), html);
  ok('visits=1', (await text('#page')).includes('visits this session: 1'));
  await b.screenshot(join(shots, '5-about.png'));
  await b.eval("document.querySelector('nav a[href=\"/about?x=1\"]').click()");
  await b.waitFor("document.querySelector('#page').innerText.includes('visits this session: 2')");
  ok('sessionStorage counter persisted across route runs', true);

  // timers + websocket
  await b.eval("document.querySelector('nav a[href=\"/live\"]').click()");
  await b.waitFor("document.querySelectorAll('#msgs li').length >= 1");
  ok('websocket echo', (await text('#msgs li')) === 'got: echo: hello from ruu');
  const t1 = Number((await text('#ticks')).split(': ')[1]);
  await new Promise((r) => setTimeout(r, 400));
  const t2 = Number((await text('#ticks')).split(': ')[1]);
  ok('interval timer ticks', t2 > t1, `${t1} -> ${t2}`);
  await b.screenshot(join(shots, '6-live.png'));
  ok('no program errors', !(await b.eval("document.getElementById('out').innerText.includes('error')")), await text('#out'));
  ok('no console exceptions', !b.logs.some((l) => l.startsWith('exception')), JSON.stringify(b.logs));
} catch (e) { fail++; console.log('FAIL exception', e.message); console.log(b.logs); await b.screenshot(join(shots, 'failure.png')).catch(() => {}); }
console.log(`\n${pass} passed, ${fail} failed. screenshots: ${shots}`);
b.close(); s.close();
process.exit(fail ? 1 : 0);
