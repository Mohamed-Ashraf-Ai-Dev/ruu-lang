// THE PREDICATE THE DEVICE STAGES TRUST, PROVED ON FILES BUILT HERE.
//
// tools/png_ok.py answers one question - is this a usable screenshot, or a blank frame that would be
// read as one - and every device picture in tools/emu.sh goes through it. It answered wrongly: a
// solid black 340x110 frame written by ffmpeg was reported "ok, more than one pixel value", because
// the check counted distinct bytes in the decompressed stream and assumed a uniform frame carries
// filter byte 0 on every row. ffmpeg picks filters per row (it used 1 and 4 here), so the stream held
// three distinct bytes and a frame with nothing drawn in it passed. That is the exact case the file
// exists to catch, and it is the case behind the blank window the device runs produced on 27 Dec.
//
// The files below are built in this test rather than shipped, so the cases are the encoder's real
// behaviour and not an illustration: the same pixels written with filter 0, with sub, with up and with
// paeth must all be rejected, a frame with two distinct pixels must pass, and a solid RED frame must
// be rejected too - its bytes are 255 and 0, so a byte count would have passed it while a pixel count
// does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'png-ok-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const W = 34;
const H = 11;

function chunk(type, body) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

let table = null;
function crc32(buf) {
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = 0xffffffff;
  for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
  return c ^ 0xffffffff;
}

// One RGB row through a real PNG filter, so the encoder in this test is the encoder the failure came
// from: it emits the filter byte the filter needs, not a zero.
function filteredRow(filter, pixels, prev, bpp = 3) {
  const stride = pixels.length;
  const out = Buffer.alloc(stride + 1);
  out[0] = filter;
  for (let x = 0; x < stride; x++) {
    const a = x >= bpp ? pixels[x - bpp] : 0;
    const b = prev ? prev[x] : 0;
    const c = prev && x >= bpp ? prev[x - bpp] : 0;
    let pred = 0;
    if (filter === 1) pred = a;
    else if (filter === 2) pred = b;
    else if (filter === 3) pred = (a + b) >> 1;
    else if (filter === 4) {
      const p = a + b - c;
      const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    out[x + 1] = (pixels[x] - pred) & 0xff;
  }
  return out;
}

// pixels: array of rows, each an array of RGB triples flattened to bytes. filters: one per row.
function png(rows, filters) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 2;   // colour type: truecolour RGB
  const parts = [];
  let prev = null;
  for (let y = 0; y < H; y++) {
    const f = filters[y % filters.length];
    const row = filteredRow(f, rows[y], prev);
    parts.push(row);
    // prev must be the UNFILTERED row for filters 2/3/4 to be applied correctly by the reader
    prev = Buffer.from(rows[y]);
  }
  const idat = deflateSync(Buffer.concat(parts));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const solid = (r, g, b) => Array.from({ length: H }, () => Buffer.alloc(W * 3).map((_, i) => [r, g, b][i % 3]));
function twoTone() {
  const rows = Array.from({ length: H }, () => Buffer.alloc(W * 3).map((_, i) => [10, 20, 30][i % 3]));
  // one pixel in the middle is different, which is all a real frame needs
  rows[5][3 * 17] = 200;
  return rows;
}

function ok(file) {
  const r = spawnSync(process.execPath === undefined ? 'python3' : 'python3', [join(root, 'tools/png_ok.py'), file], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function write(name, bytes) {
  const p = join(dir, name);
  writeFileSync(p, bytes);
  return p;
}

test('a solid black frame is rejected whatever filter the encoder chose', () => {
  for (const [name, filters] of [['none', [0]], ['sub', [1]], ['up', [2]], ['paeth', [4]], ['adaptive', [1, 4]]]) {
    const v = ok(write(`solid-${name}.png`, png(solid(0, 0, 0), filters)));
    assert.equal(v.status, 1, `solid black with filter ${name} must be rejected: ${v.out}`);
    assert.match(v.out, /every pixel is the same value/);
  }
});

test('a solid RED frame is rejected: its bytes are 255 and 0, so a byte count would have passed it', () => {
  const v = ok(write('solid-red.png', png(solid(255, 0, 0), [1, 4])));
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /every pixel is the same value/);
});

test('a frame with one different pixel passes, under every filter', () => {
  for (const [name, filters] of [['none', [0]], ['adaptive', [1, 4]], ['up', [2]], ['paeth', [4]]]) {
    const v = ok(write(`two-tone-${name}.png`, png(twoTone(), filters)));
    assert.equal(v.status, 0, `a frame with content must pass under filter ${name}: ${v.out}`);
    assert.match(v.out, /ok, 34x11, more than one pixel value/);
  }
});

test('a zero-byte file, a truncated file and a missing file are all rejected, each in its own words', () => {
  const empty = ok(write('empty.png', Buffer.alloc(0)));
  assert.equal(empty.status, 1, empty.out);
  assert.match(empty.out, /zero bytes/);
  const good = png(twoTone(), [1, 4]);
  const cut = ok(write('cut.png', good.subarray(0, 40)));
  assert.equal(cut.status, 1, cut.out);
  assert.match(cut.out, /truncated|bad signature|does not decompress|no IDAT/);
  const gone = ok(join(dir, 'not-here.png'));
  assert.equal(gone.status, 1, gone.out);
  assert.match(gone.out, /cannot read/);
});

test('an unknown filter type is a fact about the file, not a verdict about the picture', () => {
  const bytes = png(twoTone(), [0]);
  // flip the first row's filter byte to 7, which PNG does not define
  const idx = bytes.indexOf(Buffer.from('IDAT', 'latin1')) + 4;
  const inflatedAt = bytes[idx - 4];
  assert.ok(inflatedAt >= 0);
  const bad = Buffer.from(bytes);
  // rebuild with an illegal filter on row 0 instead of patching compressed bytes
  const rows = twoTone();
  const parts = [];
  let prev = null;
  for (let y = 0; y < H; y++) {
    parts.push(filteredRow(y === 0 ? 7 : 0, rows[y], prev));
    prev = Buffer.from(rows[y]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const illegal = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(parts))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  const v = ok(write('illegal-filter.png', illegal));
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /unknown filter type 7/);
});
