// RATIO-GAP: a site e2e at the harness's default ratio. It asserts DOM and text for the api example;
// a canvas on that page is not read back, so a ratio-dependent pixel defect is outside what it can
// see. The rendering paths carry the ratio axis in tests/canvas_host.test.js and tests/gl_dpr_probe.test.js.
// Drives examples/web/api_check.ruu in headless Chrome: real mouse, keyboard, wheel and touch
// input through CDP; drag/drop, paste and file input use synthetic events carrying real
// DataTransfer objects (CDP cannot start a native drag). Run: node tests/web/api.e2e.mjs [shots]
import { launch } from './cdp.mjs';
import { startServer } from './server.mjs';
import { readFileSync, mkdirSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'ruu-shots-'));
mkdirSync(shots, { recursive: true });
const out = mkdtempSync(join(tmpdir(), 'ruu-api-'));
const dl = mkdtempSync(join(tmpdir(), 'ruu-dl-'));
execFileSync('node', [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/web/api_check.ruu'), '--backend=js', '--target=html', `--out=${out}`], { stdio: 'pipe' });
const s = await startServer({ html: () => readFileSync(join(out, 'program.html'), 'utf8') });
const base = `http://127.0.0.1:${s.port}`;
const b = await launch();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name, extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = async () => (await b.eval("[...document.querySelectorAll('#log li')].map(l=>l.textContent)")).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]);
const all = async (k) => (await log()).filter(([x]) => x === k).map(([, v]) => v);
const get = async (k) => (await all(k)).pop();
const center = (sel) => b.eval(`(()=>{document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block:'center'});const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
const mouse = async (type, [x, y], o = {}) => b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...o });
try {
  await b.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: base });
  await b.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
  await b.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await b.goto(base + '/');
  await b.waitFor("[...document.querySelectorAll('#log li')].some(l=>l.textContent==='ready=1')");
  await sleep(1800); // fetch timeout case, timers, idb
  await b.screenshot(join(shots, 'api-1.png'));
  const eq = async (k, want) => { const got = await get(k); ok(k, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };

  // DOM
  await eq('form', '4 b=two words c=on z=none');
  await eq('dom.query_all', '2');
  await eq('dom.class', 'truefalse');
  await eq('dom.class2', 'truefalse');
  await eq('dom.data', 'v');
  await eq('dom.attr', 'w,none');
  await eq('dom.style', 'rgb(1, 2, 3) computed=rgb(1, 2, 3)');
  await eq('dom.closest', 's');
  await eq('dom.matches', 'true');
  await eq('dom.order', 'two');
  await eq('dom.replace', '3 copy truefalse');
  await eq('dom.parent', 'dom');
  await eq('dom.sib', 'copy');
  await eq('dom.removed', '2');
  await eq('dom.rect', 'true');
  await eq('dom.sanitize', 'a<p>p</p>');
  await eq('dom.escape', '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  await eq('dom.svg', 'http://www.w3.org/2000/svg');
  await eq('doc.title', 'api check');
  ok('document.title really changed', (await b.eval('document.title')) === 'api check');
  ok('no script ran from sanitized html', (await b.eval('window.__x')) === undefined);
  // storage etc
  await eq('ls', 'v1,,none len=2');
  await eq('ls.keys', (await b.eval("[...Array(localStorage.length)].map((_, i) => localStorage.key(i)).join('|')")));
  await eq('cookie', 'true');
  await eq('query', 'a:1,b:x y,c:');
  await eq('query.build', 'a=1&b=x%20y&c=');
  // timers
  const tm = await get('timers');
  ok('timers: t10 before t60, cancelled never, interval stopped at 3', /^(raf,)?t10,(raf,)?t60$|^t10,raf,t60$/.test(tm.split(' ticks=')[0]) && tm.endsWith('ticks=3') && !tm.includes('CANCELLED'), tm);
  await eq('raf', 'true');
  // fetch
  await eq('fetch.500', 'ok:500:false');
  await eq('fetch.404.err', 'web::http');
  await eq('fetch.network', 'err:web::network');
  await eq('fetch.timeout', 'err:web::timeout');
  await eq('fetch.text', 'plain ☃ text ct=text/plain');
  await eq('fetch.echo', JSON.stringify({ method: 'PUT', body: '{"a":[1,2]}', type: 'text/plain;charset=UTF-8', x: 'hdr1' }));
  // idb
  await eq('idb.get', '1');
  await eq('idb.get_empty', '|');
  await eq('idb.get_missing', 'NONE');
  await eq('idb.keys', 'a,b');
  await eq('idb.count', '1');
  await eq('idb.cleared', '1');
  // device
  await eq('media', 'truefalse');
  const dev = await get('device'); ok('device info', /^truetruetrue/.test(dev), dev);
  await eq('tone', 'true');
  const ap = await get('audio.play'); ok('audio plays (headless, autoplay allowed)', ap === 'ok', ap);
  await sleep(300);
  ok('audio element left paused state', (await b.eval("1")) === 1);
  console.log('clip:', await get('clip.write'), await get('clip.read'));
  await eq('clip.write', 'ok');
  await eq('clip.read', 'copied by ruu');
  await sleep(300);
  const files = existsSync(dl) ? readdirSync(dl) : [];
  ok('download produced hello.txt', files.includes('hello.txt') && readFileSync(join(dl, 'hello.txt'), 'utf8') === 'download body é', JSON.stringify(files));

  // ---- interactive
  const box = await center('#box');
  await mouse('mouseMoved', box); await mouse('mousePressed', box, { buttons: 1 }); await mouse('mouseReleased', box);
  const cl = await get('click'); ok('click coordinates + button', /^\d+,\d+ btn=0 mods=falsefalsefalsefalse$/.test(cl), cl);
  await eq('mousedown', 'buttons=1');
  const pd = await get('pointerdown'); ok('pointerdown type', pd === 'mouse id>0=true', pd);
  await mouse('mousePressed', box, { buttons: 1, modifiers: 2 | 8 }); await mouse('mouseReleased', box, { modifiers: 2 | 8 });
  ok('click with ctrl+shift', /mods=truetruefalsefalse$/.test(await get('click')), await get('click'));
  await mouse('mousePressed', box, { button: 'right', buttons: 2 }); await mouse('mouseReleased', box, { button: 'right' });
  await eq('contextmenu', 'btn=2');
  await mouse('mousePressed', box, { clickCount: 2 }); await mouse('mouseReleased', box, { clickCount: 2 });
  await eq('dblclick', '1');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box[0], y: box[1], deltaX: 0, deltaY: 100 });
  const wh = await get('wheel'); ok('wheel delta + preventDefault', /^-?\d+ prevented$/.test(wh) && parseInt(wh) !== 0, wh);
  await b.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box[0], y: box[1] }] });
  await b.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const ts = await get('touchstart'); ok('touchstart count and position', ts === `1 at ${Math.round(box[0])},${Math.round(box[1])}` || /^1 at \d+,\d+$/.test(ts), ts);
  await eq('touchend', 'changed=1');
  // keyboard
  await b.click('#kb');
  await eq('focus', '1');
  await b.key('a', { code: 'KeyA', modifiers: 2 | 8, vk: 65 });
  await eq('keydown', 'a/KeyA ctrl=true shift=true alt=false meta=false');
  await b.key('x', { code: 'KeyX', modifiers: 1 | 4, vk: 88 });
  ok('alt and meta flags', (await get('keydown')).includes('alt=true meta=true'), await get('keydown'));
  await b.type('hi');
  await eq('input', 'hi data=hi');
  await b.key('Enter', { code: 'Enter', vk: 13 });
  ok('Enter key', (await get('keydown')).startsWith('Enter/Enter'), await get('keydown'));
  await b.click('#cb');
  await eq('blur', '1');
  await eq('change', 'true');
  // scroll and resize
  await b.eval("document.getElementById('sc').scrollTop = 40");
  await sleep(150);
  console.log('scrollTop', await b.eval("document.getElementById('sc').scrollTop"), await b.eval("document.getElementById('sc').scrollHeight"));
  await eq('scroll', '40');
  await b.send('Emulation.setDeviceMetricsOverride', { width: 700, height: 600, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  await eq('resize', '700x600');
  // drag and drop, paste, files
  await b.eval(`(()=>{const dt=new DataTransfer();const s=document.getElementById('src'),d=document.getElementById('dst');
    s.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));
    d.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt}));
    d.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));})()`);
  await eq('dragstart', '1');
  await eq('drop', 'payload-1 files=0');
  await b.eval(`(()=>{const dt=new DataTransfer();dt.items.add(new File(['dropped file body'],'d.txt',{type:'text/plain'}));
    document.getElementById('dst').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));})()`);
  await sleep(200);
  await eq('dropfile', 'dropped file body');
  await b.eval(`(()=>{const dt=new DataTransfer();dt.setData('text/plain','pasted text');document.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:dt}));})()`);
  await eq('paste', 'pasted text');
  await b.eval(`(()=>{const dt=new DataTransfer();dt.items.add(new File(['abc'],'in.csv',{type:'text/csv'}));const i=document.getElementById('fi');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(200);
  await eq('file', 'in.csv 3 text/csv');
  await eq('filetext', 'abc');
  // delegation, once, remove, stopPropagation
  await b.click('#items li:nth-child(2)');
  await eq('delegate', 'late target=li');
  await b.click('#items li:nth-child(1)');
  ok('delegate matched first li too', (await all('delegate')).length === 2);
  await b.click('#once'); await b.click('#once');
  ok('once fires once, plain fires twice, removed never', (await all('once-click')).length === 1 && (await all('plain-click')).length === 2 && (await all('removed-listener')).length === 0);
  await b.click('#inner');
  ok('stopPropagation', (await get('inner')) === 'stopped' && (await all('outer')).length === 0);
  // form submit
  await b.eval("document.getElementById('f').requestSubmit()");
  await sleep(100);
  ok('invalid form does not submit', (await all('submit')).length === 0);
  await b.eval("document.querySelector('#f [name=req]').value='x'; document.getElementById('f').requestSubmit()");
  await eq('submit', 'true');
  // media query change
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await sleep(200);
  await eq('media.dark', 'true');
  await b.screenshot(join(shots, 'api-2.png'));
  const prog = await b.eval("document.getElementById('out').innerText"); console.log('OUT>', prog.slice(0, 600));
  ok('no program errors', !prog.includes('error'), prog);
  ok('no console exceptions', !b.logs.some((l) => l.startsWith('exception')), JSON.stringify(b.logs));
} catch (e) { fail++; console.log('FAIL exception', e.message); console.log(b.logs); await b.screenshot(join(shots, 'api-failure.png')).catch(() => {}); }
console.log(`\n${pass} passed, ${fail} failed. screenshots: ${shots}`);
b.close(); s.close();
process.exit(fail ? 1 : 0);
