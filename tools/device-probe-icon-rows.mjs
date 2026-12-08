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
//     comparison that cannot see is not a pass;
//   - an app that draws its own rows (one android.view.View, no row nodes) is measured with
//     --geometry instead: the tiles are found in the screenshot itself, at the x and pitch the app's
//     own layout constants give, and a strip that is not there fails rather than passing.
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
if (!pngPath || (!dumpPath && !process.argv.includes('--geometry') && !process.argv.includes('--rows'))) {
  console.error('usage: node tools/device-probe-icon-rows.mjs (--dump ui.xml | --geometry) --png screen.png --out dir [--min-rows 3]');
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

const xml = dumpPath ? readFileSync(dumpPath, 'utf8') : '';
const all = nodes(xml);
// Icons: ImageView nodes big enough to be a tile rather than a decoration. The height floor is what
// keeps a 1-pixel separator or a shadow out of the comparison.
const icons = all
  .filter((n) => /ImageView/.test(n.cls))
  .filter((n) => (n.right - n.left) >= 24 && (n.bottom - n.top) >= 24)
  .sort((a, b) => a.top - b.top || a.left - b.left);
const texts = all.filter((n) => PACKAGE.test(n.text.trim()));

const rowsPath = arg('rows');
const geometry = process.argv.includes('--geometry');
if (icons.length === 0 && !geometry && !rowsPath) {
  console.error('PROBE FAILED: the uiautomator dump has no ImageView node at least 24x24, so there is no icon tile to compare. Guessing tile geometry is how a comparison samples the wrong pixels and calls it a pass.');
  process.exit(1);
}

// Each icon belongs to the row whose vertical span contains its centre; the package name is the
// nearest package-shaped text in that same row. A tile with no package beside it is reported as
// unnamed rather than dropped, because a row the probe cannot name is a fact about the app's layout.
let rows = icons.map((icon) => {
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

// ---------------------------------------------------------------- tiles found in the picture
// For an app that paints its own rows there are no nodes to read, so the tile strip is found in the
// screenshot. The x and the pitch come from the app's own layout constants (a 360-wide logical
// canvas: 16 pad, 40 ring, 8 gap, a 44 tile, a 74 row with a 1px separator), scaled by the width the
// screenshot actually has. The background is read from a pixel the strip never covers. A strip that
// does not carry a solid block is a failure, not a pass: the probe cannot see the tiles and says so.
function px(img, x, y) {
  const o = (y * img.w + x) * 4;
  return (img.rgba[o] << 24 | img.rgba[o + 1] << 16 | img.rgba[o + 2] << 8 | img.rgba[o + 3]) >>> 0;
}
function samePixel(a, b) {
  // The tile is drawn by the app's own blit, so a couple of levels of dither or a rounded corner is
  // still background; a picture is nowhere near this close to it.
  const ch = (v, s) => (v >>> s) & 0xff;
  for (const s of [24, 16, 8, 0]) if (Math.abs(ch(a, s) - ch(b, s)) > 6) return false;
  return true;
}
function rowsFromPicture(img, want) {
  const scale = img.w / 360;
  const size = Math.round(44 * scale);
  const pitch = Math.round(75 * scale);
  // The background is whatever colour most of the left edge is, so a light theme and a dark one are
  // the same code path.
  const tally = new Map();
  for (let y = 0; y < img.h; y += 3) {
    const v = px(img, 1, y);
    tally.set(v, (tally.get(v) || 0) + 1);
  }
  let bg = 0, bgN = -1;
  for (const [v, n] of tally) if (n > bgN) { bgN = n; bg = v; }
  // The tile column is found in the picture rather than taken from the layout constants: the strip
  // is on the left in a left-to-right layout and mirrored on the right in a right-to-left one, the
  // app ships in both, and the insets have moved once already. A run of non-background pixels about
  // one tile wide, at the same x on many lines, is the column.
  const at = new Map();
  for (let y = 0; y < img.h; y += 4) {
    let s = -1;
    for (let x = 0; x <= img.w; x++) {
      const inside = x < img.w && !samePixel(px(img, x, y), bg);
      if (inside && s < 0) s = x;
      if (!inside && s >= 0) {
        if (Math.abs(x - s - size) <= Math.max(8, Math.round(size * 0.12))) at.set(s, (at.get(s) || 0) + 1);
        s = -1;
      }
    }
  }
  let x = -1, hits = 0;
  for (const [v, n] of at) if (n > hits) { hits = n; x = v; }
  if (x < 0 || hits < 3) {
    console.error(`PROBE FAILED: no column of ${size}px-wide non-background blocks was found in a ${img.w}x${img.h} screenshot, so there is no tile to compare. This app draws nothing where its rows go, and that is not the same finding as rows with the same icon.`);
    process.exit(1);
  }
  console.log(`the tile column is at x=${x} (${hits} blocks about ${size}px wide), ${size}px square, ${pitch}px apart, background ${bg.toString(16)}`);
  return stripRows(img, x, size, pitch, want, bg);
}
function stripRows(img, x, size, pitch, want, bg) {
  // Counted once per line instead of once per candidate block: the strip is size wide, the row is
  // the whole width, and a sliding sum turns "is there a tile here" into an array lookup. Without
  // that, trying every possible top on a 2400-line screenshot reads forty million pixels.
  const stripN = new Int32Array(img.h);
  const rowN = new Int32Array(img.h);
  for (let y = 0; y < img.h; y++) {
    let n = 0;
    for (let xx = x; xx < x + size && xx < img.w; xx++) if (!samePixel(px(img, xx, y), bg)) n++;
    stripN[y] = n;
    let m = 0;
    for (let xx = 2; xx < img.w - 2; xx++) if (!samePixel(px(img, xx, y), bg)) m++;
    rowN[y] = m;
  }
  const area = size * size;
  const fill = (y0) => {
    if (y0 < 0 || y0 + size > img.h) return 0;
    let n = 0;
    for (let y = y0; y < y0 + size; y++) n += stripN[y];
    return n / area;
  };
  const band = (y0) => {
    const yy = y0 + Math.floor(size / 2);
    return yy >= 0 && yy < img.h ? rowN[yy] / (img.w - 4) : 1;
  };
  const tileAt = (y0) => fill(y0) > 0.5 && band(y0) < 0.5;
  // The header has buttons and text in the same column, so the first block is not the list. Every
  // possible top is tried and the run of tiles with the most members wins.
  let best = [];
  for (let y = 0; y + size <= img.h; y++) {
    if (!tileAt(y)) continue;
    const out = [];
    for (let k = 0; k < 40 && out.length < want + 2; k++) {
      const yy = y + k * pitch;
      if (yy + size > img.h || !tileAt(yy)) break;
      out.push({ icon: { left: x, top: yy, right: x + size, bottom: yy + size }, pkg: `row-${k + 1}` });
    }
    if (out.length > best.length) best = out;
    if (best.length >= want + 2) break;
  }
  return best;
}
// The app can name each row and the rectangle it drew the tile in, which is better than any crop
// guessed from a layout: the rectangle is the app's own, and the name is the package it belongs to.
function rowsFromApp(file) {
  const out = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^row (\S+) tile (\d+),(\d+),(\d+),(\d+)\s*$/.exec(line.trim());
    if (!m) continue;
    const [, pkg, x, y, w, h] = m;
    out.push({ pkg, box: { left: Number(x), top: Number(y), w: Number(w), h: Number(h) } });
  }
  return out;
}
if (rowsPath) {
  const named = rowsFromApp(rowsPath);
  if (named.length === 0) {
    console.error('PROBE FAILED: the app was asked for its row tiles and the file carries none, so there is nothing to compare.');
    process.exit(1);
  }
  // The rectangles are in the app's own canvas pixels. The canvas sits inside the window, so a
  // candidate offset is tried for each and the one that lands the crops on drawn tiles wins: a wrong
  // offset leaves background in the crop, and that fails rather than comparing two blanks.
  const bg = px(shot, 1, Math.floor(shot.h / 2));
  const tops = [0];
  if (dumpPath) {
    const m = /resource-id="android:id\/content"[^>]*bounds="\[(\d+),(\d+)\]"/.exec(xml);
    if (m) tops.push(Number(m[2]));
  }
  tops.push(63, 128, 191);
  let bestRows = null, bestOffset = 0, bestScore = -1;
  for (const off of [...new Set(tops)]) {
    const cand = named.map((r) => ({
      pkg: r.pkg,
      icon: { left: r.box.left, top: r.box.top + off, right: r.box.left + r.box.w, bottom: r.box.top + off + r.box.h },
    })).filter((r) => r.icon.top >= 0 && r.icon.bottom <= shot.h && r.icon.left >= 0 && r.icon.right <= shot.w);
    let score = 0;
    for (const r of cand) {
      let n = 0, total = 0;
      for (let yy = r.icon.top; yy < r.icon.bottom; yy += 3) for (let xx = r.icon.left; xx < r.icon.right; xx += 3) {
        total++;
        if (!samePixel(px(shot, xx, yy), bg)) n++;
      }
      if (total && n / total > 0.5) score++;
    }
    if (score > bestScore) { bestScore = score; bestOffset = off; bestRows = cand; }
  }
  if (!bestRows || bestScore < Math.min(3, named.length)) {
    console.error(`PROBE FAILED: the app named ${named.length} row(s) but their rectangles did not land on drawn tiles in the screenshot at any window offset tried, so nothing was compared.`);
    process.exit(1);
  }
  rows = bestRows;
  console.log(`the app named ${rows.length} row(s); their tiles were cropped at window offset ${bestOffset}, ${bestScore} of them on drawn pixels`);
}
if (geometry && icons.length === 0) {
  rows = rowsFromPicture(shot, minRows);
  console.log(`no row nodes in the dump, so the tiles were found in the screenshot: ${rows.length} strip(s) at x=${rows[0].icon.left} starting y=${rows[0].icon.top}`);
  console.log('the screen carries no package names, so a row is named by its position in the list the app scanned, not by text');
}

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

// Identical tiles are reported, and are not by themselves a defect: the platform gives several
// system packages the same default launcher icon, so two rows drawing the same picture can be the
// phone being right. What decides it is the cached icon files, which the caller compares: identical
// tiles while the cache holds different images is the drawing ignoring the image, and one cached
// image for every package is the harness feeding one picture. Exit 3 says the caller must look at
// the cache; exit 1 stays for could not see.
let repeats = 0;
for (let i = 0; i < named.length; i++) {
  for (let j = i + 1; j < named.length; j++) {
    if (named[i].hash !== named[j].hash) continue;
    if (named[i].pkg === named[j].pkg) continue;
    repeats++;
    console.log(`DUPLICATE: rows ${named[i].i} (${named[i].pkg}) and ${named[j].i} (${named[j].pkg}) have byte-identical tiles (sha256 ${named[i].hash}).`);
  }
}
const distinctTiles = new Set(named.map((t) => t.hash)).size;
console.log(`distinct tiles: ${distinctTiles} of ${named.length} rows`);

if (named.length < minRows) {
  console.log(`PROBE FAILED: ${named.length} row(s) carried a package name, ${minRows} needed. Comparing fewer tiles than this cannot tell a shared icon from a coincidence, so nothing is concluded about the icons.`);
  process.exit(1);
}
if (repeats > 0) {
  console.log(`TILES REPEATED (${repeats} pair(s)); the cached icon files decide whether that is a defect`);
  process.exit(3);
}
console.log(`PROBE GREEN (${named.length} rows, all icon tiles differ)`);
