// End-to-end check of examples/js/chart_form.ruu: a form -> fetch -> Chart.js (through the js
// library) in headless Chrome against the local test server, plus localStorage/sessionStorage.
// Run: node tests/web/chart.e2e.mjs [outdir for screenshots]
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
const out = mkdtempSync(join(tmpdir(), 'ruu-chart-'));
execFileSync('node', [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/js/chart_form.ruu'), '--backend=js', '--target=html', `--out=${out}`], { stdio: 'pipe' });
const s = await startServer({ html: () => readFileSync(join(out, 'program.html'), 'utf8'), files: { '/chart.umd.js': join(root, 'examples/js/chart.umd.js') } });
const base = `http://127.0.0.1:${s.port}`;
const b = await launch();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('ok   ', name); } else { fail++; console.log('FAIL ', name, extra); } };
const text = (sel) => b.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? null`);
const chart = () => b.eval(`(() => { const c = document.querySelector('#ui canvas'); const ch = c && Chart.getChart(c); return ch ? JSON.stringify({ type: ch.config.type, labels: ch.data.labels, data: ch.data.datasets[0].data, canvases: document.querySelectorAll('#ui canvas').length }) : null; })()`);
const setSel = (id, v) => b.eval(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.value = ${JSON.stringify(v)}; })()`);
try {
  await b.goto(base + '/');
  await b.waitFor("document.getElementById('status-line')?.innerText.startsWith('drawn')");
  let c = JSON.parse(await chart());
  ok('first draw: bar chart of squares, 6 points from the server', c.type === 'bar' && c.data.join() === '1,4,9,16,25,36', JSON.stringify(c));
  ok('server saw the GET /api/series', s.seen.some((r) => r.method === 'GET' && r.path === '/api/series'), JSON.stringify(s.seen.map((r) => r.path)));
  await b.screenshot(join(shots, 'chart-1-default.png'));

  await setSel('f-series', 'cubes'); await setSel('f-kind', 'line'); await setSel('f-n', '8');
  await b.click('button[type=submit]');
  await b.waitFor("document.getElementById('status-line').innerText === 'drawn 8 points as line'");
  c = JSON.parse(await chart());
  ok('submit redraws: line chart of cubes, 8 points', c.type === 'line' && c.data.join() === '1,8,27,64,125,216,343,512', JSON.stringify(c));
  ok('old chart replaced (one canvas)', c.canvases === 1);
  ok('chart type in localStorage', (await b.eval("localStorage.getItem('chart_type')")) === 'line');
  ok('last request in sessionStorage', (await b.eval("sessionStorage.getItem('last_request')")) === 'cubes|8');
  await b.screenshot(join(shots, 'chart-2-cubes-line.png'));

  // server error path: n out of range -> 422 message, chart untouched
  await setSel('f-n', '99');
  await b.eval("document.getElementById('f-n').removeAttribute('max'); document.getElementById('f-n').removeAttribute('min')");
  await b.click('button[type=submit]');
  await b.waitFor("document.getElementById('status-line').innerText.startsWith('server refused')");
  ok('422 shown in the page', (await text('#status-line')).includes('422'), await text('#status-line'));
  c = JSON.parse(await chart());
  ok('chart unchanged after refusal', c.data.length === 8);
  await b.screenshot(join(shots, 'chart-3-refused.png'));

  // reload: storage restores the settings
  await setSel('f-n', '5'); await b.click('button[type=submit]');
  await b.waitFor("document.getElementById('status-line').innerText === 'drawn 5 points as line'");
  await b.eval('location.reload()');
  await b.waitFor("document.getElementById('status-line')?.innerText.startsWith('drawn')");
  c = JSON.parse(await chart());
  ok('reload restores type (localStorage) and request (sessionStorage)', c.type === 'line' && c.data.join() === '1,8,27,64,125', JSON.stringify(c));
  await b.screenshot(join(shots, 'chart-4-restored.png'));
  ok('no console exceptions', !b.logs.some((l) => l.startsWith('exception')), JSON.stringify(b.logs));
} catch (e) { fail++; console.log('FAIL exception', e.message); console.log(b.logs); await b.screenshot(join(shots, 'failure.png')).catch(() => {}); }
console.log(`\n${pass} passed, ${fail} failed. screenshots: ${shots}`);
b.close(); s.close();
process.exit(fail ? 1 : 0);
