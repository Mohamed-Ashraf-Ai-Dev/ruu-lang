// Compares the icon tiles of the rows an app drew, from a screenshot and a uiautomator dump.
//
// Why this exists: an app that shows one icon per installed package can be built so that every row
// gets the same image, and nothing in the build or the launch proves otherwise - the harness that
// feeds it one PNG per row will pass while the screen shows the same cube everywhere. The only
// place that can be settled is the device's own screen, after a scan of the packages that are
// actually installed on it.
//
// What it does, and refuses to do:
//   - the tiles come from uiautomator's own bounds for the icon nodes, never from guessed geometry,
//     so a layout change moves the crop instead of silently sampling the wrong pixels;
//   - every tile is hashed over its decoded pixels, so two tiles that are the same picture are
//     found whether or not the encoder wrote them differently;
//   - it reports the package name each tile belongs to, and calls identical tiles on two different
//     packages a defect;
//   - if the dump has no icon nodes, or fewer rows than asked for, it fails and says so: a
//     comparison that cannot see is not a pass.
//
// No dependencies: node's zlib plus the PNG format, because a probe that needs PIL or ImageMagick
// installed on the runner is a probe that will one day be skipped.
//
//   node tools/device-probe-icon-rows.mjs --dump ui.xml --png screen.png --out dir [--min-rows 3]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inflateSync, deflateSync } from 'node:zlib';
import { join } from 'node:path';

function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : dflt;
}

const dumpPath = arg('dump');
const pngPath = arg('png');
const outDir = arg('out', 'device-evidence');
const minRows = Number(arg('min-rows', '3'));
if (!dumpPath || !pngPath) {
  console.error('usage: node tools/device-probe-icon-rows.mjs --dump ui.xml --png screen.png --out dir [--min-rows 3]');
  process.exit(2);
}

// ---------------------------------------------------------------- uiautomator dump
// A node is one element; bounds are [left,top][right,bottom]. Text and class are attributes.
function nodes(xml) {
  const out = [];
  const re = /<node\b([^>]*)>/g;
  let m;
  while ((m = re.exec(xml))) {
    const attrs = m[1];
    const get = (k) => {
      const r = new RegExp(`${k}="([^"]*)"`).exec(attrs);
      return r ? r[1] : '';
    };
    const b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(get('bounds'));
    if (!b) continue;
    out.push({
      cls: get('class'),
      text: get('text'),
      desc: get('content-desc'),
      left: Number(b[1]), top: Number(b[2]), right: Number(b[3]), bottom: Number(b[4]),
    });
  }
  return out;
}

const PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+){1,}$/;

const xml = readFileSync(dumpPath, 'utf8');
const all = nodes(xml);
// Icons: ImageView nodes big enough to be a tile rather than a decoration. The height floor is what
// keeps a 1-pixel separator or a shadow out of the comparison.
const icons = all
  .filter((n) => /ImageView/.test(n.cls))
  .filter((n) => (n.right - n.left) >= 24 && (n.bottom - n.top) >= 24)
  .sort((a, b) => a.top - b.top || a.left - b.left);
const texts = all.filter((n) => PACKAGE.test(n.text.trim()));

if (icons.length === 0) {
  console.error('PROBE FAILED: the uiautomator dump has no ImageView node at least 24x24, so there is no icon tile to compare. Guessing tile geometry is how a comparison samples the wrong pixels and calls it a pass.');
  process.exit(1);
}

// Each icon belongs to the row whose vertical span contains its centre; the package name is the
// nearest package-shaped text in that same row. A tile with no package beside it is reported as
// unnamed rather than dropped, because a row the probe cannot name is a fact about the app's layout.
const rows = icons.map((icon) => {
  const cy = (icon.top + icon.bottom) / 2;
  const inRow = texts
    .filter((t) => (t.top + t.bottom) / 2 >= icon.top && (t.top + t.bottom) / 2 <= icon.bottom)
    .sort((a, b) => Math.abs((a.top + a.bottom) / 2 - cy) - Math.abs((b.top + b.bottom) / 2 - cy));
  return { icon, pkg: inRow.length ? inRow[0].text.trim() : '' };
});

// ---------------------------------------------------------------- PNG decode
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8, w = 0, h = 0, depth = 0, color = 0, interlace = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      depth = data[8]; color = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (depth !== 8) throw new Error(`bit depth ${depth} is not supported (screencap writes 8)`);
  if (interlace !== 0) throw new Error('interlaced PNG is not supported');
  const channels = color === 6 ? 4 : color === 2 ? 3 : color === 0 ? 1 : 0;
  if (!channels) throw new Error(`colour type ${color} is not supported`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const out = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v = (v + a) & 0xff;
      else if (filter === 2) v = (v + b) & 0xff;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      } else if (filter !== 0) throw new Error(`unknown row filter ${filter}`);
      line[x] = v;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (channels === 4) { out[o] = line[x * 4]; out[o + 1] = line[x * 4 + 1]; out[o + 2] = line[x * 4 + 2]; out[o + 3] = line[x * 4 + 3]; }
      else if (channels === 3) { out[o] = line[x * 3]; out[o + 1] = line[x * 3 + 1]; out[o + 2] = line[x * 3 + 2]; out[o + 3] = 255; }
      else { out[o] = out[o + 1] = out[o + 2] = line[x]; out[o + 3] = 255; }
    }
    prev = line;
  }
  return { w, h, rgba: out };
}

// ---------------------------------------------------------------- PNG encode (for the evidence)
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const shot = decodePng(readFileSync(pngPath));
mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------- crop, hash, compare
const tiles = rows.map((row, i) => {
  const { icon } = row;
  const l = Math.max(0, icon.left), t = Math.max(0, icon.top);
  const r = Math.min(shot.w, icon.right), b = Math.min(shot.h, icon.bottom);
  const w = r - l, h = b - t;
  if (w <= 0 || h <= 0) return { ...row, i, error: `bounds ${icon.left},${icon.top},${icon.right},${icon.bottom} are outside the ${shot.w}x${shot.h} screenshot` };
  const px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) shot.rgba.copy(px, y * w * 4, ((t + y) * shot.w + l) * 4, ((t + y) * shot.w + l + w) * 4);
  const hash = createHash('sha256').update(px).digest('hex');
  const file = join(outDir, `tile-${String(i).padStart(2, '0')}-${(row.pkg || 'unnamed').replace(/[^a-zA-Z0-9._-]/g, '_')}.png`);
  writeFileSync(file, encodePng(w, h, px));
  return { ...row, i, w, h, hash, file, px };
});

const named = tiles.filter((t) => !t.error && t.pkg);
console.log(`icon rows found: ${tiles.length}, named with a package: ${named.length}`);
for (const t of tiles) {
  if (t.error) { console.log(`  row ${t.i}: ${t.error}`); continue; }
  console.log(`  row ${t.i}: package=${t.pkg || '(no package text in the row)'} tile=${t.w}x${t.h} sha256=${t.hash.slice(0, 16)} file=${t.file}`);
}

// Identical tiles on two different packages is the defect this probe exists to find. Identical
// tiles on the same package are not: one app can legitimately appear once.
let defects = 0;
for (let i = 0; i < named.length; i++) {
  for (let j = i + 1; j < named.length; j++) {
    if (named[i].hash !== named[j].hash) continue;
    if (named[i].pkg === named[j].pkg) continue;
    defects++;
    console.log(`DEFECT: rows ${named[i].i} (${named[i].pkg}) and ${named[j].i} (${named[j].pkg}) have byte-identical icon tiles (sha256 ${named[i].hash}). Two different apps drawn with the same icon means the wrapper is handing one image to every package.`);
  }
}

if (named.length < minRows) {
  console.log(`PROBE FAILED: ${named.length} row(s) carried a package name, ${minRows} needed. Comparing fewer tiles than this cannot tell a shared icon from a coincidence, so nothing is concluded about the icons.`);
  process.exit(1);
}
if (defects > 0) {
  console.log(`PROBE RED (${defects} pair(s) of different packages share an icon tile)`);
  process.exit(1);
}
console.log(`PROBE GREEN (${named.length} rows, all icon tiles differ across different packages)`);
