// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A tiny PNG codec in plain node (node:zlib only, no packages), so the browser tests can
// read the pixels of a real screenshot and write diff images. Chrome's Page.captureScreenshot
// output is 8-bit non-interlaced; that is what this decodes. Colour types 0/2/3/4/6 are
// accepted, 16-bit is downsampled to 8. Everything comes back as RGBA.
import { deflateSync, inflateSync } from 'node:zlib';

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function decode(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error('png: not a PNG');
  let pos = 8, w = 0, h = 0, depth = 8, color = 6, interlace = 0;
  let palette = null, trns = null;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      w = body.readUInt32BE(0); h = body.readUInt32BE(4);
      depth = body[8]; color = body[9]; interlace = body[12];
    } else if (type === 'PLTE') palette = Buffer.from(body);
    else if (type === 'tRNS') trns = Buffer.from(body);
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (interlace) throw new Error('png: interlaced PNG not supported');
  if (depth !== 8 && depth !== 16) throw new Error(`png: bit depth ${depth} not supported`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  if (!channels) throw new Error(`png: colour type ${color} not supported`);
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = channels * (depth / 8); // bytes per pixel used by the filters (16-bit = 2 bytes per channel)
  const stride = w * bpp;
  const out = new Uint8Array(w * h * 4);
  const line = new Uint8Array(stride);
  const prev = new Uint8Array(stride);
  let rp = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[rp++];
    for (let i = 0; i < stride; i++) {
      const x = raw[rp++];
      const a = i >= bpp ? line[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      line[i] = filter === 0 ? x : filter === 1 ? (x + a) & 0xff : filter === 2 ? (x + b) & 0xff
        : filter === 3 ? (x + ((a + b) >> 1)) & 0xff : filter === 4 ? (x + paeth(a, b, c)) & 0xff
          : (() => { throw new Error(`png: bad filter ${filter}`); })();
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (color === 0) { const v = line[x * bpp]; out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = 255; }
      else if (color === 4) { const v = line[x * bpp]; out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = line[x * bpp + 1]; }
      else if (color === 2) { out[o] = line[x * bpp]; out[o + 1] = line[x * bpp + 1]; out[o + 2] = line[x * bpp + 2]; out[o + 3] = 255; }
      else if (color === 6) { out[o] = line[x * bpp]; out[o + 1] = line[x * bpp + 1]; out[o + 2] = line[x * bpp + 2]; out[o + 3] = line[x * bpp + 3]; }
      else { const i = line[x * bpp]; out[o] = palette[i * 3]; out[o + 1] = palette[i * 3 + 1]; out[o + 2] = palette[i * 3 + 2]; out[o + 3] = trns && i < trns.length ? trns[i] : 255; }
    }
    prev.set(line);
  }
  return { width: w, height: h, data: out };
}

function chunk(type, body) {
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, body])));
  return Buffer.concat([len, t, body, crc]);
}

// RGBA (or RGB, judged by data.length) in, PNG buffer out.
export function encode({ width, height, data }) {
  const rgba = data.length === width * height * 4;
  const bpp = rgba ? 4 : 3;
  const raw = Buffer.alloc((width * bpp + 1) * height);
  let p = 0;
  for (let y = 0; y < height; y++) {
    raw[p++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      raw[p++] = data[o]; raw[p++] = data[o + 1]; raw[p++] = data[o + 2];
      if (rgba) raw[p++] = data[o + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = rgba ? 6 : 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// The colour at one pixel, as [r,g,b,a].
export function at(img, x, y) {
  const o = (Math.round(y) * img.width + Math.round(x)) * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2], img.data[o + 3]];
}

// Count of pixels that differ by more than `tol` in any channel, plus the biggest delta.
export function compare(a, b, tol = 8) {
  if (a.width !== b.width || a.height !== b.height) return { sizeMismatch: true, diff: a.width * a.height, max: 255, box: [0, 0, a.width, a.height] };
  let diff = 0, max = 0;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    if (d > max) max = d;
    if (d > tol) {
      diff++;
      const px = (i / 4) % a.width, py = Math.floor(i / 4 / a.width);
      if (px < x0) x0 = px; if (px > x1) x1 = px;
      if (py < y0) y0 = py; if (py > y1) y1 = py;
    }
  }
  return { diff, max, box: diff ? [x0, y0, x1, y1] : null, total: a.width * a.height };
}

// A diff image: unchanged pixels dimmed grey, changed ones red.
export function diffImage(a, b, tol = 8) {
  const out = new Uint8Array(a.width * a.height * 4);
  for (let i = 0; i < out.length; i += 4) {
    const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    const g = Math.round((a.data[i] + a.data[i + 1] + a.data[i + 2]) / 3 / 3 + 100);
    if (d > tol) { out[i] = 255; out[i + 1] = 0; out[i + 2] = 0; }
    else { out[i] = out[i + 1] = out[i + 2] = g; }
    out[i + 3] = 255;
  }
  return { width: a.width, height: a.height, data: out };
}

// A cheap perceptual signature (8x8 average hash) for "did this region change at all".
export function aHash(img) {
  const n = 8, bits = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let sum = 0, count = 0;
      const xa = Math.floor(x * img.width / n), xb = Math.floor((x + 1) * img.width / n);
      const ya = Math.floor(y * img.height / n), yb = Math.floor((y + 1) * img.height / n);
      for (let py = ya; py < yb; py++) for (let px = xa; px < xb; px++) {
        const o = (py * img.width + px) * 4;
        sum += (img.data[o] * 0.299 + img.data[o + 1] * 0.587 + img.data[o + 2] * 0.114);
        count++;
      }
      bits.push(count ? sum / count : 0);
    }
  }
  const avg = bits.reduce((s, v) => s + v, 0) / bits.length;
  return bits.map((v) => (v > avg ? 1 : 0)).join('');
}
