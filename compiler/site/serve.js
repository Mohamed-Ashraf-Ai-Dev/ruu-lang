// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `ruu site serve <dir> [--port=N]`: build into a temp directory, serve it over http, rebuild
// when a file in the project (or the bundled ui library) changes, and reload open pages.
// Unknown paths get 404.html with status 404, like most static hosts. A failed rebuild keeps
// serving the last good build and shows the error on the page (also on stderr).
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, watch, mkdtempSync, readdirSync } from 'node:fs';
import { join, extname, resolve, dirname, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSite } from './build.js';

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.pdf': 'application/pdf', '.xml': 'application/xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm' };
const reloadScript = `<script>new EventSource('/__ruu_events').onmessage=(e)=>{if(e.data==='reload')location.reload()}</script>`;

export async function serveSite(dirArg, { port = 8080, projectCtx = () => ({}), log = console.log } = {}) {
  const dir = resolve(dirArg);
  const out = mkdtempSync(join(tmpdir(), 'ruu-serve-'));
  const clients = new Set();
  let lastError = '';
  const rebuild = async () => {
    try {
      const r = await buildSite(dir, { out, projectCtx: await projectCtx() });
      lastError = '';
      log(`built ${r.routes.length} route(s) [${r.routes.map((x) => x.route).join(' ')}]${r.warnings.length ? `, ${r.warnings.length} warning(s)` : ''}`);
      r.warnings.forEach((w) => log(`warning: ${w}`));
    } catch (e) {
      lastError = String(e && e.message ? e.message : e);
      log(`build failed: ${lastError}`);
    }
    for (const c of clients) c.write('data: reload\n\n');
  };
  await rebuild();
  const server = createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); res.end(); return; }
    if (p === '/__ruu_events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (lastError) {
      res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><pre style="padding:1rem;color:#b3261e;white-space:pre-wrap">${lastError.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>${reloadScript}`);
      return;
    }
    let f = resolve(join(out, p));
    let code = 200;
    if (f !== out && !f.startsWith(out + sep)) { res.writeHead(403); res.end(); return; }
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f)) { f = join(out, '404.html'); code = 404; }
    let body = readFileSync(f);
    const type = types[extname(f)] ?? 'application/octet-stream';
    if (type.startsWith('text/html')) body = Buffer.from(body.toString('utf8').replace('</body>', `${reloadScript}</body>`));
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  });
  // A busy port (a second `ruu site serve`, anything else on 8080) falls back to a free one;
  // the actual port is in the log line either way. An explicit port of 0 asks for a free one.
  await new Promise((r, j) => {
    server.once('error', (e) => {
      if (e && e.code === 'EADDRINUSE' && port !== 0) { server.listen(0, '127.0.0.1', r); return; }
      j(e);
    });
    server.listen(port, '127.0.0.1', r);
  });
  const actual = server.address().port;
  log(`serving ${dir} at http://127.0.0.1:${actual}/ (watching for changes)`);
  let timer = null;
  let busy = false;
  const trigger = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (busy) { trigger(); return; }
      busy = true; await rebuild(); busy = false;
    }, 120);
  };
  // fs.watch's recursive mode only exists on macOS and Windows; on Linux (and Termux) it
  // throws, which left serve with no watching at all. Watch each directory instead, rescanning
  // after every change so directories created later are picked up. Dependency directories and
  // build output are not watched.
  const SKIP_DIRS = new Set(['node_modules', 'dist', 'out']);
  const watchers = new Map();
  const watchTree = (root) => {
    const walk = (d) => {
      if (watchers.has(d)) return;
      let w;
      try { w = watch(d, watchedTrigger); } catch { return; }
      watchers.set(d, w);
      let names;
      try { names = readdirSync(d); } catch { return; }
      for (const name of names) {
        if (SKIP_DIRS.has(name) || name.startsWith('.')) continue;
        const p = join(d, name);
        try { if (statSync(p).isDirectory()) walk(p); } catch { /* vanished mid-scan */ }
      }
    };
    walk(root);
  };
  const rescan = () => { watchTree(dir); watchTree(join(dirname(fileURLToPath(import.meta.url)), '..', 'stdruu')); };
  // Watchers rescan (new directories get watchers) and then debounce a rebuild.
  const watchedTrigger = () => { rescan(); trigger(); };
  rescan();
  return { port: actual, out, close() { watchers.forEach((x) => x.close()); clients.forEach((c) => c.end()); server.close(); clearTimeout(timer); } };
}
