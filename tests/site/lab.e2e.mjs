// RATIO-GAP: this site e2e sets deviceScaleFactor 1 at every viewport it checks, and it asserts DOM
// structure and text, not canvas pixels. What it cannot see is a layout or canvas defect that only
// appears on a scaled display; the rendering paths carry that axis in the unit tests.
// examples/site/lab end to end in headless Chrome (phone-sized window, 390 px wide):
// keyed list, a WebGL canvas inside a routed page, a Chart.js chart that fits the phone.
// Run: node tests/site/lab.e2e.mjs [shots]      RUU_SITE_WASM=1 builds the site with --wasm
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
const out = mkdtempSync(join(tmpdir(), 'ruu-lab-'));
execFileSync('node', [join(root, 'bin/ruu.js'), 'site', 'build', join(root, 'examples/site/lab'), `--out=${out}`, ...(process.env.RUU_SITE_WASM ? ['--wasm'] : [])], { stdio: 'pipe' });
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
const b = await launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let pass = 0, fail = 0;
// headless Chrome will not open a window narrower than 500 px: emulate a 390x800 phone instead
await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name, extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (sel) => b.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? null`);
const count = (sel) => b.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
const q = (sel, expr) => b.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});return e?(${expr}):null})()`);
const rows = () => b.eval("Array.from(document.querySelectorAll('#list > div > div')).map((w) => w.querySelector('li').dataset.id + ':' + w.querySelector('li').dataset.build)");
try {
  await b.goto(base + '/');
  await b.waitFor("document.querySelectorAll('#list li').length === 3");
  ok('ui::description: one meta, last value wins', JSON.stringify(await b.eval("[...document.querySelectorAll('meta[name=description]')].map(m=>m.content)")) === '["lab second"]', JSON.stringify(await b.eval("[...document.querySelectorAll('meta[name=description]')].map(m=>m.content)")));
  ok('ui::css: same text added once', (await b.eval("[...document.querySelectorAll('style[data-ruu]')].filter(s=>s.textContent.includes('lab-x')).length")) === 1);
  ok('phone width', (await b.eval('innerWidth')) <= 400, String(await b.eval('innerWidth')));
  ok('keyed list: 3 rows built once', JSON.stringify(await rows()) === '["1:1","2:2","3:3"]', JSON.stringify(await rows()));

  // type in row 2, click its counter twice
  await b.click('#list li[data-id="2"] input');
  await b.type('hello');
  await b.click('#list li[data-id="2"] button');
  await b.click('#list li[data-id="2"] button');
  ok('row 2 holds its own state', (await q('#list li[data-id="2"] b', 'e.textContent')).includes('clicks:2') && (await q('#list li[data-id="2"] input', 'e.value')) === 'hello');

  await b.click('#add');
  await b.waitFor("document.querySelectorAll('#list li').length === 4");
  ok('add: existing rows kept, one new row built', JSON.stringify(await rows()) === '["1:1","2:2","3:3","4:4"]', JSON.stringify(await rows()));
  ok('add: row 2 input and counter survived', (await q('#list li[data-id="2"] input', 'e.value')) === 'hello' && (await q('#list li[data-id="2"] b', 'e.textContent')).includes('clicks:2'));

  await b.click('#list li[data-id="2"] input');
  await b.click('#reverse');
  await b.waitFor("document.querySelector('#list li').dataset.id === '4'");
  ok('reverse: order flipped, no row rebuilt', JSON.stringify(await rows()) === '["4:4","3:3","2:2","1:1"]', JSON.stringify(await rows()));
  ok('reverse: input text kept', (await q('#list li[data-id="2"] input', 'e.value')) === 'hello');
  await b.click('#list li[data-id="2"] button');
  ok('reverse: row 2 counter still live', (await q('#list li[data-id="2"] b', 'e.textContent')).includes('clicks:3'));

  await b.click('#drop');
  await b.waitFor("document.querySelectorAll('#list li').length === 3");
  ok('drop first: vanished row gone, others untouched', JSON.stringify(await rows()) === '["3:3","2:2","1:1"]', JSON.stringify(await rows()));
  await b.click('#add'); await b.click('#add');
  await b.waitFor("document.querySelectorAll('#list li').length === 5");
  ok('adds after a drop build new rows only', JSON.stringify(await rows()) === '["3:3","2:2","1:1","5:5","6:6"]', JSON.stringify(await rows()));
  ok('no stray row wrappers', await b.eval("document.querySelectorAll('#list > div').length") === 1);
  await b.screenshot(join(shots, 'lab-1-keyed.png'));

  // WebGL inside the routed page
  await b.eval("document.querySelectorAll('header a')[1].click()");
  await b.waitFor("document.querySelector('#glbox canvas')");
  ok('gl: canvas is inside the page area, not at the top of #ui', await b.eval("document.querySelector('#glbox canvas').closest('main') !== null && document.querySelector('#ui').firstElementChild.tagName !== 'CANVAS'"));
  const px = () => b.eval("(()=>{const c=document.querySelector('#glbox canvas');const t=document.createElement('canvas');t.width=c.width;t.height=c.height;const x=t.getContext('2d');x.drawImage(c,0,0);return Array.from(x.getImageData(10,10,1,1).data)})()");
  await b.eval("window.__glc = document.querySelector('#glbox canvas').getContext('webgl2') || document.querySelector('#glbox canvas').getContext('webgl')");
  const p1 = await px();
  ok('gl: context created and the clear colour is on the canvas', p1[1] > 150 && p1[0] < 60, JSON.stringify(p1));
  ok('gl: page says the context id is not 0', !(await q('main', 'e.innerText')).includes('context 0'));
  ok('gl: canvas fits a 390 px phone', (await b.eval("document.querySelector('#glbox canvas').getBoundingClientRect().right")) <= 390);
  await b.screenshot(join(shots, 'lab-2-gl.png'));
  await b.eval("document.querySelectorAll('header a')[0].click()");
  await b.waitFor("document.querySelector('#list')");
  ok('gl: canvas leaves the DOM with its route', (await count('canvas')) === 0);
  ok('gl: leaving the route freed the context and its objects', JSON.stringify(await b.eval('ruuHost.$gl_live()')) === '{"contexts":0,"objects":0}', JSON.stringify(await b.eval('ruuHost.$gl_live()')));
  ok('gl: the browser was told to drop the context', await b.eval('window.__glc.isContextLost()'));
  await b.eval("document.querySelectorAll('header a')[1].click()");
  await b.waitFor("document.querySelector('#glbox canvas')");
  const p2 = await px();
  ok('gl: coming back builds a working canvas again', p2[1] > 150 && p2[0] < 60, JSON.stringify(p2));
  ok('gl: exactly one canvas after two visits', (await count('canvas')) === 1);
  ok('gl: one live context after two visits (no leak)', (await b.eval('ruuHost.$gl_live().contexts')) === 1);

  // Chart.js
  await b.eval("document.querySelectorAll('header a')[2].click()");
  await b.waitFor("document.getElementById('chart-status').innerText.startsWith('chart')", 12000);
  ok('chart: type is read from the config, not "object"', (await text('#chart-status')) === 'chart type bar', await text('#chart-status'));
  const box = await b.eval("(()=>{const r=document.querySelector('#chartbox canvas').getBoundingClientRect();return [r.left,r.right,document.documentElement.scrollWidth,innerWidth]})()");
  ok('chart: canvas fits the 390 px phone, no sideways scroll', box[1] <= 390 && box[2] <= box[3], JSON.stringify(box));
  ok('chart: canvas keeps its aspect ratio', await b.eval("(()=>{const c=document.querySelector('#chartbox canvas');return Math.abs(c.width/c.height - 560/320) < 0.05})()"));
  await b.screenshot(join(shots, 'lab-3-chart.png'));
  // resize after creation: the phone turns sideways (844 wide), then back to 390
  const dims = () => b.eval("(()=>{const c=document.querySelector('#chartbox canvas');const r=c.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height),document.documentElement.scrollWidth,innerWidth]})()");
  await b.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  await b.waitFor("document.querySelector('#chartbox canvas').getBoundingClientRect().width > 500", 4000).catch(() => {});
  const wide = await dims();
  ok('chart: grows when the window gets wider (to the 560 cap)', wide[0] >= 540 && wide[0] <= 561 && wide[2] <= wide[3], JSON.stringify(wide));
  await b.screenshot(join(shots, 'lab-3b-chart-wide.png'));
  await b.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true });
  await b.waitFor("document.querySelector('#chartbox canvas').getBoundingClientRect().width < 300", 4000).catch(() => {});
  const narrow = await dims();
  ok('chart: shrinks to fit a 320 px phone, no sideways scroll', narrow[0] <= 320 && narrow[2] <= narrow[3], JSON.stringify(narrow));
  ok('chart: aspect ratio kept after resizes', Math.abs(narrow[0] / narrow[1] - 560 / 320) < 0.05, JSON.stringify(narrow));
  await b.screenshot(join(shots, 'lab-3c-chart-narrow.png'));
  await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  // an effect that traps must not stop the page
  b.logs.length = 0;
  await b.eval("document.querySelectorAll('header a')[3].click()");
  await b.waitFor("document.getElementById('counter')");
  ok('trap page: bad effect runs fine first', (await text('#bad')) === 's=0 v=1', await text('#bad'));
  await b.click('#boom');
  await sleep(300);
  ok('trap page: the failing effect is reported on the console', b.logs.some((l) => /error|bounds/.test(l) && /out of bounds|ui effect/.test(l)), JSON.stringify(b.logs));
  ok('trap page: an effect queued after the failing one in the same flush still ran', (await text('#good')) === 'g=1', await text('#good'));
  await b.click('#inc'); await b.click('#inc');
  await b.waitFor("document.getElementById('counter').innerText === 'n=2'");
  ok('trap page: other effects keep updating', true);
  await b.click('#late');
  await b.click('#inc');
  await b.waitFor("document.getElementById('late-text')?.innerText === 'late n=3'");
  ok('trap page: effects created after the trap still track', true);
  ok('trap page: a page that traps again keeps going', await (async () => { await b.click('#boom'); await b.click('#inc'); await b.waitFor("document.getElementById('counter').innerText === 'n=4'"); return true; })());
  await b.screenshot(join(shots, 'lab-4-trap.png'));
  // repeated route visits with a trap each time: the page stays alive and memory stays flat
  const loop = (n) => b.eval(`(async()=>{const h=[...document.querySelectorAll('header a')];const tick=()=>new Promise(r=>queueMicrotask(()=>queueMicrotask(()=>queueMicrotask(r))));for(let i=0;i<${n};i++){h[3].click();await tick();document.getElementById('boom').click();await tick();h[0].click();await tick();}return 1})()`);
  const heap = async () => { await b.send('HeapProfiler.collectGarbage'); return b.eval('performance.memory.usedJSHeapSize/1048576'); };
  await loop(300); const h0 = await heap();
  await loop(1500); const h1 = await heap();
  ok('1500 more trap visits: heap after GC grew less than 4 MB (was ~8 KB per visit)', h1 - h0 < 4, `${h0.toFixed(1)} -> ${h1.toFixed(1)} MB`);
  await b.eval("document.querySelectorAll('header a')[3].click()");
  await b.waitFor("document.getElementById('inc')");
  await b.click('#inc');
  ok('page still alive after 1800 traps', /^n=\d+$/.test(await text('#counter')), await text('#counter'));
  await b.eval("document.querySelectorAll('header a')[0].click()");
  b.logs.length = 0;
  ok(process.env.RUU_SITE_WASM ? 'program runs from app.wasm' : 'program runs from app.mjs', (await b.eval("performance.getEntriesByType('resource').some((e) => e.name.endsWith('app.wasm'))")) === !!process.env.RUU_SITE_WASM);
  ok('no program errors', !b.logs.some((l) => l.startsWith('error:')), JSON.stringify(b.logs));
  ok('no console exceptions', !b.logs.some((l) => l.startsWith('exception')), JSON.stringify(b.logs));
} catch (e) { fail++; console.log('FAIL exception', e.message); console.log(b.logs); await b.screenshot(join(shots, 'lab-failure.png')).catch(() => {}); }
console.log(`\n${pass} passed, ${fail} failed. screenshots: ${shots}`);
b.close(); front.close(); front.closeAllConnections?.();
process.exit(fail ? 1 : 0);
