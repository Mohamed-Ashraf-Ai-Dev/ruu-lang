// Wasm heap cost of a trap: visits /trap and clicks `boom` (traps) or `inc` (does not) N times, and
// compares how much heap the runtime carved. Measured: one round (three navigations) costs ~28 KB either way (a real leak in the wasm backend
// that frees only some owned values, see docs/SITE.md), a trap itself adds well under 1 KB. Run: node tests/site/trap_heap.e2e.mjs
// (needs zig, see docs/BACKENDS.md)
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, extname, dirname } from 'node:path'; import { fileURLToPath } from 'node:url'; import { tmpdir } from 'node:os';
const tree = join(dirname(fileURLToPath(import.meta.url)), '..', '..'); const site = join(tree, 'examples/site/lab'); const n = 600;
const { launch } = await import(join(tree, 'tests/web/cdp.mjs'));
const out = mkdtempSync(join(tmpdir(), 'ruu-nm-'));
execFileSync('node', [join(tree, 'bin/ruu.js'), 'site', 'build', site, `--out=${out}`, '--wasm'], { stdio: 'pipe' });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json' };
const front = createServer((req, res) => { let f = join(out, decodeURIComponent(req.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html'); let c = 200; if (!existsSync(f)) { f = join(out, '404.html'); c = 404; } res.writeHead(c, { 'content-type': types[extname(f)] ?? 'application/octet-stream' }); res.end(readFileSync(f)); });
await new Promise((r) => front.listen(0, '127.0.0.1', r));
const b = await launch({});
await b.send('Page.addScriptToEvaluateOnNewDocument',{source:"const oi=WebAssembly.instantiate;WebAssembly.instantiate=async function(...a){const r=await oi.apply(this,a);window.__wi=r.instance||r;return r;}"});
await b.goto(`http://127.0.0.1:${front.address().port}/`);
await b.waitFor("document.querySelectorAll('header a').length>1 && window.__wi");
const visit = (id, k) => b.eval(`(async()=>{const h=[...document.querySelectorAll('header a')];const t=()=>new Promise(r=>queueMicrotask(()=>queueMicrotask(()=>queueMicrotask(r))));for(let i=0;i<${k};i++){h[3].click();await t();document.getElementById('${id}').click();await t();h[0].click();await t();}return 1})()`);
const taken = async () => Number(await b.eval('Number(window.__wi.exports.ruu_rt_heap_taken())'));
await visit('inc', 50); let t0 = await taken(); await visit('inc', n); const calm = (await taken() - t0) / n;
await visit('boom', 50); t0 = await taken(); await visit('boom', n); const trap = (await taken() - t0) / n;
const extra = trap - calm;
console.log(`visit without trap: ${calm.toFixed(0)} B, visit with a trap: ${trap.toFixed(0)} B, the trap adds ${extra.toFixed(0)} B`);
const okk = extra < 1024;
console.log(okk ? 'ok    a caught trap adds under 1 KB of wasm heap' : 'FAIL  a caught trap adds 1 KB or more');
b.close(); front.close(); process.exit(okk ? 0 : 1);
