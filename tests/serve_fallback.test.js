// `ruu site serve` on a busy port falls back to a free one instead of crashing, and serves
// the common media/font MIME types. Uses a real build of a tiny fixture project; no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { serveSite } from '../compiler/site/serve.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// A minimal site project: one route, one asset of an otherwise-untyped extension.
const makeProject = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-serve-test-'));
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, 'public'));
  writeFileSync(join(dir, 'site.json'), JSON.stringify({ title: 'ServeTest', entry: 'src/main.ruu' }));
  writeFileSync(join(dir, 'src', 'main.ruu'), 'fn main() { print("hi"); }\n');
  writeFileSync(join(dir, 'public', 'font.woff2'), 'wOF2fake');
  writeFileSync(join(dir, 'public', 'pic.avif'), 'fake');
  return dir;
};

const get = (port, path) => new Promise((resolve, reject) => {
  import('node:http').then(({ get }) => {
    const req = get({ host: '127.0.0.1', port, path }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
    });
    req.on('error', reject);
  });
});

test('busy port falls back to a free one; media MIME types are served', async () => {
  const dir = makeProject();
  try {
    // Occupy a port with an unrelated server, then ask serveSite for the same one.
    const blocker = createServer((q, s) => { s.end('x'); });
    await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
    const busyPort = blocker.address().port;
    try {
      const logs = [];
      const s1 = await serveSite(dir, { port: busyPort, log: (m) => logs.push(m) });
      try {
        assert.notEqual(s1.port, busyPort, 'must fall back to a free port');
        assert.ok(s1.port > 0);
        const page = await get(s1.port, '/');
        assert.equal(page.status, 200);
        assert.ok(page.type.startsWith('text/html'), page.type);
        const font = await get(s1.port, '/font.woff2');
        assert.equal(font.status, 200);
        assert.equal(font.type, 'font/woff2');
        const avif = await get(s1.port, '/pic.avif');
        assert.equal(avif.type, 'image/avif');
      } finally {
        s1.close();
      }
    } finally {
      blocker.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
