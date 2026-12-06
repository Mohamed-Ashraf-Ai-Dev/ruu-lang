// Host stand-in for the Android wrapper's platform bridges (NOT the real wrapper): same file protocol as
// compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java. Usage: node fake_wrapper.js <app dir>
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
const dir = process.argv[2];
let lastH = '', lastS = '', lastK = '', n = 0;
const rd = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8').trim(); } catch { return ''; } };
const rdRaw = (f) => { try { let s = fs.readFileSync(path.join(dir, f), 'utf8'); if (s.endsWith('\n')) s = s.slice(0, -1); return s; } catch { return ''; } };
const wr = (f, s) => { fs.writeFileSync(path.join(dir, f + '.tmp'), s); fs.renameSync(path.join(dir, f + '.tmp'), path.join(dir, f)); };
let said = false;
setInterval(() => {
  if (!said) { said = true; console.log('ready'); }
  n += 3; wr('accel.txt', `${n} 120 9780 310 host_fake_accel`);
  const h = rdRaw('http_req.txt');
  if (h && h !== lastH) {
    lastH = h;
    const nl = h.indexOf('\n');
    const line1 = nl < 0 ? h : h.slice(0, nl);
    const body = nl < 0 ? '' : h.slice(nl + 1);
    const sp = line1.indexOf(' ');
    if (sp < 0) return;
    const id = line1.slice(0, sp);
    const rest = line1.slice(sp + 1);
    const post = rest.startsWith('POST ');
    let url = rest, ctype = '';
    if (post) { const p = rest.split(' '); url = p[1] || ''; ctype = p[2] || 'application/octet-stream'; }
    const mod = url.startsWith('https') ? https : http;
    const headers = { 'User-Agent': 'ruu' };
    if (post) { headers['Content-Type'] = ctype; headers['Content-Length'] = Buffer.byteLength(body); }
    const rq = mod.request(url, { method: post ? 'POST' : 'GET', headers }, (res) => {
      let b = ''; const ci = res.socket.getCipher ? res.socket.getCipher().name : '-';
      res.on('data', (d) => { b += d; });
      res.on('end', () => wr('http_resp.txt', `${id} ${res.statusCode} ${url.startsWith('https') ? 'https' : 'http'} ${ci}\n${b}`));
    });
    rq.on('error', (e) => wr('http_resp.txt', `${id} error - -\n${e.message}`));
    if (post) rq.write(body);
    rq.end();
  }
  const k = rd('kbd_req.txt');
  if (k && k !== lastK) {
    lastK = k; const cmd = k.split(' ')[1];
    if (cmd === 'show') { setTimeout(() => wr('kbd_text.txt', '1 0\nhi there'), 200); setTimeout(() => wr('kbd_text.txt', '2 1\nhi there'), 400); }
    if (cmd === 'clear') wr('kbd_text.txt', '3 0\n');
  }
  const s = rd('snd_req.txt');
  if (s && s !== lastS) { lastS = s; const [id, , ms] = s.split(' '); setTimeout(() => wr('snd_resp.txt', `${id} ok wrote=1 head=1/1 playstate=3`), +ms); }
}, 50);
