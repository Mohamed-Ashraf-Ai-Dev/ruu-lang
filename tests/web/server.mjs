// Local test server for the web library tests: serves a built program.html at every non-API
// path (so history-mode routing works), a small JSON notes API, an echo WebSocket at /ws,
// and a few endpoints that misbehave on purpose (/api/slow, /api/status/<n>, /api/text).
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function startServer({ html, port = 0, files = {} }) {
  const notes = [{ id: 1, title: 'First note', body: 'Seeded on the server.' }];
  const seen = [];
  const products = [
    { id: 1, name: 'Ruu Mug', price_cents: 1250, desc: 'Ceramic mug, 350 ml.', color: '#e8a87c' },
    { id: 2, name: 'Compiler Poster', price_cents: 2400, desc: 'A0 print of the pipeline.', color: '#85dcba' },
    { id: 3, name: 'Sticker Pack', price_cents: 500, desc: 'Ten vinyl stickers.', color: '#c38d9e' },
    { id: 4, name: 'Desk Mat', price_cents: 3900, desc: 'Large felt desk mat.', color: '#41b3a3' },
  ];
  const orders = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let data = ''; const chunks = [];
    req.on('data', (c) => { chunks.push(c); data += c; });
    req.on('end', () => {
      seen.push({ method: req.method, path: url.pathname, type: req.headers['content-type'] ?? '', body: data, headers: req.headers });
      const json = (code, obj, extra = {}) => { res.writeHead(code, { 'content-type': 'application/json', 'x-served-by': 'ruu-test', ...extra }); res.end(JSON.stringify(obj)); };
      if (url.pathname === '/api/products') { const q = (url.searchParams.get('q') ?? '').toLowerCase(); return json(200, products.filter((p) => p.name.toLowerCase().includes(q))); }
      const pm = url.pathname.match(/^\/api\/products\/(\d+)$/);
      if (pm) { const p = products.find((x) => x.id === Number(pm[1])); return p ? json(200, p) : json(404, { error: 'no such product' }); }
      if (url.pathname === '/api/orders' && req.method === 'POST') {
        let b; try { b = JSON.parse(data); } catch { return json(400, { error: 'bad json' }); }
        const errors = {};
        if (!b.name || b.name.trim().length < 2) errors.name = 'Name is required';
        if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(b.email ?? '')) errors.email = 'Email looks wrong';
        if (!/^\d{5}$/.test(b.zip ?? '')) errors.zip = 'ZIP must be 5 digits';
        else if (b.zip === '00000') errors.zip = 'We do not deliver to 00000';
        if (!b.items || !b.items.length) errors.items = 'Cart is empty';
        if (Object.keys(errors).length) return json(422, { errors });
        const total = b.items.reduce((a, it) => a + (products.find((p) => p.id === it.id)?.price_cents ?? 0) * it.qty, 0);
        const o = { id: orders.length + 100, name: b.name, email: b.email, total_cents: total }; orders.push(o); return json(201, o);
      }
      const om = url.pathname.match(/^\/api\/orders\/(\d+)$/);
      if (om) { const o = orders.find((x) => x.id === Number(om[1])); return o ? json(200, o) : json(404, { error: 'no such order' }); }
      if (url.pathname === '/api/series') {
        const n = Number(url.searchParams.get('n')); const kind = url.searchParams.get('kind');
        if (!Number.isInteger(n) || n < 2 || n > 12) return json(422, { error: 'n must be 2..12' });
        const f = { squares: (i) => i * i, cubes: (i) => i ** 3, triangular: (i) => (i * (i + 1)) / 2 }[kind];
        if (!f) return json(422, { error: 'unknown series' });
        return json(200, { labels: Array.from({ length: n }, (_, i) => `#${i + 1}`), values: Array.from({ length: n }, (_, i) => f(i + 1)) });
      }
      if (files[url.pathname]) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(readFileSync(files[url.pathname])); }
      if (url.pathname === '/api/notes' && req.method === 'GET') return json(200, notes);
      if (url.pathname === '/api/notes' && req.method === 'POST') {
        let b; try { b = JSON.parse(data); } catch { return json(400, { error: 'bad json' }); }
        if (!b.title || b.title.length < 3) return json(422, { error: 'title too short' });
        const n = { id: notes.length + 1, title: b.title, body: b.body ?? '' }; notes.push(n); return json(201, n);
      }
      const m = url.pathname.match(/^\/api\/notes\/(\d+)$/);
      if (m) { const n = notes.find((x) => x.id === Number(m[1])); return n ? json(200, n) : json(404, { error: 'no such note' }); }
      const s = url.pathname.match(/^\/api\/status\/(\d+)$/);
      if (s) { res.writeHead(Number(s[1]), { 'content-type': 'text/plain' }); return res.end(`status ${s[1]}`); }
      if (url.pathname === '/api/slow') { setTimeout(() => json(200, { slow: true }), 1500); return; }
      if (url.pathname === '/api/text') { res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': 'srv=1; Path=/' }); return res.end('plain ☃ text'); }
      if (url.pathname === '/api/bin') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(Buffer.from(Array.from({ length: 256 }, (_, i) => (i + 250) % 256))); }
      if (url.pathname === '/api/upload') { const raw = Buffer.concat(chunks); res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`${raw.length} ${raw.toString('hex')}`); }
      if (url.pathname === '/api/echo') return json(200, { method: req.method, body: data, type: req.headers['content-type'] ?? '', x: req.headers['x-test'] ?? '' });
      if (url.pathname.startsWith('/api/')) return json(404, { error: 'unknown endpoint' });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(typeof html === 'function' ? html() : html);
    });
  });
  // WebSocket echo (RFC 6455, text frames only), enough for the tests.
  server.on('upgrade', (req, socket) => {
    if (req.url !== '/ws') { socket.destroy(); return; }
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const frame = (op, payload) => { const b = Buffer.from(payload); const h = b.length < 126 ? Buffer.from([0x80 | op, b.length]) : Buffer.from([0x80 | op, 126, b.length >> 8, b.length & 255]); return Buffer.concat([h, b]); };
    socket.on('data', (buf) => {
      const op = buf[0] & 15; let len = buf[1] & 127; let off = 2;
      if (len === 126) { len = buf.readUInt16BE(2); off = 4; }
      const mask = buf.subarray(off, off + 4); off += 4;
      const p = Buffer.from(buf.subarray(off, off + len)).map((v, i) => v ^ mask[i % 4]);
      if (op === 8) { socket.write(frame(8, Buffer.from([0x03, 0xe8]))); socket.end(); return; }
      if (op === 1) {
        const t = p.toString();
        if (t === 'bye') { socket.write(frame(8, Buffer.concat([Buffer.from([0x03, 0xe8]), Buffer.from('bye')]))); socket.end(); return; }
        socket.write(frame(1, 'echo: ' + t));
      }
    });
    socket.on('error', () => {});
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port, notes, orders, seen, close: () => server.close() })));
}

if (process.argv[1] && process.argv[1].endsWith('server.mjs') && process.argv[2]) {
  const s = await startServer({ html: () => readFileSync(process.argv[2], 'utf8'), port: Number(process.argv[3] ?? 8099) });
  console.log(`http://127.0.0.1:${s.port}/`);
}
