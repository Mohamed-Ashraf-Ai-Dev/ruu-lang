// tools/png_ok.py answers "is this a usable screenshot". A frame of the launcher is usable as a PNG
// and useless as evidence: run 51923963070 filed the home screen as the frame of a resize, after the
// app had been force-removed. These tests build the frames themselves - flat, antialiased, and
// launcher-shaped - and check that the reader refuses the one that is not the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-pngok-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) {
    c = (crc ^ b) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, body) {
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, body])));
  return Buffer.concat([len, t, body, crc]);
}
// A truecolour PNG, filter 0 on every line, so the frame is exactly the pixels asked for.
function png(path, w, h, pixel) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  let p = 0;
  for (let y = 0; y < h; y++) {
    raw[p++] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x, y);
      raw[p++] = r; raw[p++] = g; raw[p++] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  writeFileSync(path, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]));
}
const check = (path) => spawnSync('python3', [join(root, 'tools/png_ok.py'), path], { cwd: root, encoding: 'utf8' });

test('a flat app frame passes', () => {
  const p = join(dir, 'app.png');
  png(p, 60, 120, (x, y) => [[255, 253, 247], [28, 92, 60], [239, 236, 225]][Math.floor(x / 20 + y / 40) % 3]);
  const r = check(p);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok, 60x120/);
});

test('an antialiased frame in the thousands of colours still passes', () => {
  // Text edges are what put a real app frame at 1,854-2,480 distinct colours; a threshold that
  // refused that would refuse every frame of a screen with Arabic text on it.
  const p = join(dir, 'antialiased.png');
  png(p, 200, 300, (x, y) => [x % 60, y % 60, (x + y) % 60]);
  const r = check(p);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('a launcher-shaped frame is refused, with the count', () => {
  const p = join(dir, 'launcher.png');
  png(p, 120, 240, (x, y) => [(x * 7 + y * 13) % 251, (x * 31 + y * 17) % 253, (x * 11 + y * 29) % 249]);
  const r = check(p);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /launcher-shaped: \d+ distinct colours/);
});

test('a solid frame is still refused as before', () => {
  const p = join(dir, 'solid.png');
  png(p, 10, 10, () => [0, 0, 0]);
  const r = check(p);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /every pixel is the same value/);
});
