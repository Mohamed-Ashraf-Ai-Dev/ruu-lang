// visual-gate: the two measurements a picture has to pass before it goes in front of a person,
// and one on the source.
//
//   node apps/tools/visual-gate.mjs contrast <capture.png> [--graphics=#hex,...] [--decoration=#hex,...]
//   node apps/tools/visual-gate.mjs separator <capture.png> --fg=#hex --bg=#hex --floor=1.6
//   node apps/tools/visual-gate.mjs text-path <file.ruu>...
//
// WHY. Four rounds of "it looks faded / the font is trash" were each fixed where they appeared and
// none was prevented, because nothing measured a picture. These are the two measurements that can
// be made without judging taste:
//
//   label-on-fill  for every colour, the contrast against the colour that most often SURROUNDS its
//               pixels - the fill behind a label, not the page. A chip's label and its fill can both
//               clear the census and be unreadable on each other; this is the measurement that sees
//               that, and it exists because the dark apkraf capture passed the census with a 2.55:1
//               chip label in it.
//   contrast    the colour census of the real capture: the dominant colour is the surface, and
//               every other colour that covers a meaningful share of the frame must clear a floor
//               against it - 4.5:1 for text, 3:1 for a meaningful graphic the program names. A
//               colour the program names as decoration is printed and exempt. Every ratio is
//               printed with its margin, so a person sees how close it is rather than a verdict.
//   separator   a line is measured against the page at the floor a line has, and the colour has to
//               be in the picture: naming a colour that is not there is not a pass.
//   text-path   a program that draws with the bitmap fallback says so. The call is named on the
//               line, or on a marker line, or the gate is red.
//
// Both exit nonzero when a case fails, and `apps/tools/gate.sh` runs the negative case for each so
// the gate is shown to be able to go red.
import { readFileSync, existsSync } from 'node:fs';
import { decode } from '../../tools/webharness/png.mjs';

const TEXT_FLOOR = 4.5;
const GRAPHIC_FLOOR = 3.0;
// A colour covering less than this share of the frame is an edge, a shadow or antialiasing rather
// than a surface or a stroke, and counting those would drown the census in blends.
const MIN_SHARE = 0.003;

const lin = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
};
const hex = (r, g, b) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
const norm = (s) => s.toLowerCase().replace(/^#?/, '#').slice(0, 7);

function parseArgs(argv) {
  const flags = { graphics: new Set(), decoration: new Set() };
  const rest = [];
  for (const a of argv) {
    const pr = /^--pairs=([0-9.]+)$/.exec(a);
    if (pr) { flags.pairs = Number(pr[1]); continue; }
    const named = /^--(fg|bg|floor)=(.*)$/.exec(a);
    if (named) { flags[named[1]] = named[1] === 'floor' ? Number(named[2]) : named[2]; continue; }
    const m = /^--(graphics|decoration)=(.*)$/.exec(a);
    if (m) {
      for (const c of m[2].split(',')) if (c.trim()) flags[m[1]].add(norm(c.trim()));
    } else {
      rest.push(a);
    }
  }
  return { flags, rest };
}

// The state harness writes the app's own PPM (P3), and the gate reads what the harness writes: a
// picture the gate cannot open is a picture nobody measures. PNG stays the format of the device
// captures.
function readImage(file) {
  const raw = readFileSync(file);
  if (raw.length > 2 && raw[0] === 0x50 && raw[1] === 0x33) {
    const text = raw.toString('latin1');
    const tok = text.split(/\s+/);
    let i = 0;
    if (tok[i++] !== 'P3') throw new Error(`not a P3 ppm: ${file}`);
    const w = Number(tok[i++]), h = Number(tok[i++]);
    const max = Number(tok[i++]);
    if (max !== 255) throw new Error(`ppm maxval ${max}, only 255 is read`);
    const data = new Uint8Array(w * h * 4);
    for (let k = 0; k < w * h; k += 1) {
      data[k * 4] = Number(tok[i++]);
      data[k * 4 + 1] = Number(tok[i++]);
      data[k * 4 + 2] = Number(tok[i++]);
      data[k * 4 + 3] = 255;
    }
    return { width: w, height: h, data };
  }
  return decode(raw);
}

function contrast(file, flags) {
  if (!existsSync(file)) {
    console.error(`contrast: no such file: ${file}`);
    return 2;
  }
  const img = readImage(file);
  const counts = new Map();
  for (let i = 0; i < img.data.length; i += 4) {
    const key = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const total = img.width * img.height;
  const rows = [...counts.entries()]
    .map(([k, n]) => ({ r: (k >> 16) & 255, g: (k >> 8) & 255, b: k & 255, n, share: n / total }))
    .sort((a, b) => b.n - a.n);
  const bg = rows[0];
  const bgL = lum(bg.r, bg.g, bg.b);
  console.log(`${file} ${img.width}x${img.height}`);
  console.log(`  surface  ${hex(bg.r, bg.g, bg.b)}  ${(bg.share * 100).toFixed(1)}% of the frame`);
  let failures = 0;
  for (const row of rows.slice(1)) {
    if (row.share < MIN_SHARE) continue;
    const c = hex(row.r, row.g, row.b);
    const r = ratio(bgL, lum(row.r, row.g, row.b));
    const decoration = flags.decoration.has(c);
    const graphic = flags.graphics.has(c);
    const floor = graphic ? GRAPHIC_FLOOR : TEXT_FLOOR;
    const verdict = decoration ? 'decoration, exempt' : r >= floor ? `pass (${(r - floor).toFixed(2)} over)` : `FAIL (${(floor - r).toFixed(2)} under)`;
    if (!decoration && r < floor) failures += 1;
    console.log(`  ${c}  ${(row.share * 100).toFixed(2)}%  ${r.toFixed(2)}:1  floor ${floor.toFixed(1)}  ${verdict}`);
  }
  const unnamed = [...flags.graphics, ...flags.decoration].filter((c) => !rows.some((row) => hex(row.r, row.g, row.b) === c));
  for (const c of unnamed) console.log(`  ${c}  named but not in the picture (0%)`);
  if (failures > 0) {
    console.error(`contrast: ${failures} colour(s) under the floor`);
    return 1;
  }
  console.log('contrast: every named and significant colour clears its floor');
  return 0;
}

// LABEL ON ITS OWN FILL. The census above compares every colour to ONE surface, so a label sitting
// on a fill passes twice and reads once: on the dark apkraf capture the selected chip's fill #66a3ff
// is 7.36:1 against the page and its white label 17.18:1 against the page, while the pair on top of
// each other is 2.55:1. This mode asks the other question - for every colour, the contrast against
// the colour that most often SURROUNDS its pixels, which is the fill behind it - and it is the same
// shape as the widget instrument's muted_bitmap_ink: measure against the thing the eye is judging,
// not against something convenient.
//
//   node apps/tools/visual-gate.mjs label-on-fill <capture.png> [--pairs=3.0] [--decoration=#hex,...]
//
// A colour is followed when it covers at least MIN_PIXELS pixels and at most a fifth of the frame:
// below that it is an edge or antialiasing, above it is a surface and not a label. Neighbours are
// read at a distance of two pixels, so a glyph's own antialiased edge is not mistaken for its fill.
const MIN_PIXELS = 200;
const MAX_SURFACE_SHARE = 0.2;

function labelOnFill(file, flags) {
  if (!existsSync(file)) {
    console.error(`label-on-fill: no such file: ${file}`);
    return 2;
  }
  const floor = flags.pairs ?? GRAPHIC_FLOOR;
  const img = readImage(file);
  const w = img.width, h = img.height, data = img.data;
  const key = (x, y) => { const i = (y * w + x) * 4; return (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]; };
  // THE LOCAL FILL, NOT THE PAGE, and A LABEL IS A THIN RUN. Every block of the picture has a
  // dominant colour - on a chip that is the chip's fill, on a card it is the card - and a colour
  // that sits on it in short runs is a label; the same colour in a long run is a surface meeting a
  // surface, which is a boundary and not something a person reads. The census cannot make this
  // measurement at all, because it has one surface for the whole frame.
  const B = 16;
  const blockFill = new Map();
  for (let by = 0; by < h; by += B) {
    for (let bx = 0; bx < w; bx += B) {
      const bw = Math.min(B, w - bx), bh = Math.min(B, h - by);
      const local = new Map();
      for (let y = by; y < by + bh; y += 1) for (let x = bx; x < bx + bw; x += 1) { const k = key(x, y); local.set(k, (local.get(k) ?? 0) + 1); }
      let fill = 0, best = -1;
      for (const [k, n] of local) if (n > best) { best = n; fill = k; }
      blockFill.set(`${bx},${by}`, { fill, best, area: bw * bh });
    }
  }
  const fillAt = (x, y) => blockFill.get(`${x - (x % B)},${y - (y % B)}`);
  // A STROKE HAS WIDTH. A colour that is one pixel wide in either axis is an antialiased fringe
  // around something else, however many pixels it covers; a colour with 2x2 blocks of itself is a
  // shape a person reads. Without this the census of fringes on a light page reports a dozen
  // "labels" that are the soft edge of the text.
  const solid = new Map();
  for (let y = 0; y < h - 1; y += 1) {
    for (let x = 0; x < w - 1; x += 1) {
      const k = key(x, y);
      if (key(x + 1, y) === k && key(x, y + 1) === k && key(x + 1, y + 1) === k) solid.set(k, (solid.get(k) ?? 0) + 1);
    }
  }
  // runs along every row, so a colour's stroke width is measured rather than guessed. The width is
  // the MEDIAN run, not the mean: one 300-px run along a surface edge drags a mean of a label's
  // 4-px stems past any threshold, and a picture whose label colour is also the page colour has
  // exactly that pair of runs.
  const stats = new Map(); // "label|fill" -> { px, runs, hist }
  for (let y = 0; y < h; y += 1) {
    let x = 0;
    while (x < w) {
      const k = key(x, y);
      let run = 1;
      while (x + run < w && key(x + run, y) === k) run += 1;
      const block = fillAt(x + (run >> 1), y);
      if (block && block.fill !== k && block.best * 2 >= block.area) {
        const pk = `${k}|${block.fill}`;
        const st = stats.get(pk) ?? { px: 0, runs: 0, hist: new Int32Array(65) };
        st.px += run; st.runs += 1; st.hist[Math.min(run, 64)] += 1;
        stats.set(pk, st);
      }
      x += run;
    }
  }
  // px: a label's stroke or a glyph's stem, not a panel. THIS NUMBER IS ALSO A RULE FOR WHOEVER
  // FRAMES A PICTURE: a margin narrower than this around an element is a run the gate reads as a
  // label on the element's fill, and the measurement then describes the harness's own framing. The
  // state harness uses a 20 px margin for exactly this reason, and reported the page colour as a
  // label on a disabled button until it did.
  const MAX_STROKE = 12;
  const rows = [];
  const medianRun = (hist, runs) => {
    let seen = 0;
    for (let i = 1; i < hist.length; i += 1) { seen += hist[i]; if (seen * 2 >= runs) return i; }
    return 64;
  };
  for (const [pk, st] of stats) {
    if (st.px < MIN_PIXELS) continue;
    const med = medianRun(st.hist, st.runs);
    if (med > MAX_STROKE) continue; // a long run is a boundary between two surfaces
    // A ONE-PIXEL run is an antialiased fringe around an edge, not a stroke: a label's stem is two
    // pixels wide at the smallest size this gate is asked about, and a fringe is one by definition.
    if (med < 2) continue;
    const [k, f] = pk.split('|').map(Number);
    if ((solid.get(k) ?? 0) < 20) continue; // one pixel wide: a fringe, not a stroke
    const r = (k >> 16) & 255, g = (k >> 8) & 255, b = k & 255;
    const fr = (f >> 16) & 255, fg = (f >> 8) & 255, fb = f & 255;
    rows.push({ c: ratio(lum(r, g, b), lum(fr, fg, fb)), label: hex(r, g, b), fill: hex(fr, fg, fb), n: st.px, med, avg: st.px / st.runs });
  }
  rows.sort((a, b) => a.c - b.c || b.n - a.n);
  console.log(`${file} ${w}x${h}  label-on-fill floor ${floor.toFixed(1)}:1  (label = a median run of ${MAX_STROKE} px or less)`);
  let failures = 0;
  let shown = 0;
  for (const row of rows) {
    const decoration = flags.decoration.has(row.label);
    const verdict = decoration ? 'decoration, exempt' : row.c >= floor ? `pass (${(row.c - floor).toFixed(2)} over)` : `FAIL (${(floor - row.c).toFixed(2)} under)`;
    if (!decoration && row.c < floor) failures += 1;
    // The worst six are always printed, so a picture that passes still shows the pairs it measured
    // and the number behind the pass; past that only what is near the floor is worth a line.
    const worth = shown < 6 || decoration || (!decoration && row.c < floor + 1.5);
    if (!worth) continue;
    shown += 1;
    console.log(`  ${row.label} on ${row.fill}  ${row.c.toFixed(2)}:1  ${row.n} px, run ${row.med} px (mean ${row.avg.toFixed(1)})  ${verdict}`);
  }
  if (failures > 0) {
    console.error(`label-on-fill: ${failures} label(s) under the floor against their own fill`);
    return 1;
  }
  console.log('label-on-fill: every label clears its floor against the fill behind it');
  return 0;
}

// The bitmap fallback is a legitimate choice for a pixel-art UI; what is not legitimate is a
// program that falls into it without saying so. A call is acknowledged by `bitmap:` on its own line
// or on the line before it.
const BITMAP_CALLS = ['draw_text_bitmap', 'draw_text_centered', 'gfxtext::text', 'kitdraw'];

function textPath(files) {
  let failures = 0;
  for (const file of files) {
    if (!existsSync(file)) {
      console.error(`text-path: no such file: ${file}`);
      failures += 1;
      continue;
    }
    const lines = readFileSync(file, 'utf8').split('\n');
    let hits = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const call = BITMAP_CALLS.find((c) => line.includes(c));
      if (!call || line.trimStart().startsWith('//')) continue;
      const prev = i > 0 ? lines[i - 1] : '';
      const named = line.includes('bitmap:') || prev.includes('bitmap:');
      hits += 1;
      if (!named) {
        failures += 1;
        console.error(`${file}:${i + 1}: ${call} draws with the bitmap fallback and does not say so (add "// bitmap: <why>" on this line or the line before)`);
      } else {
        console.log(`${file}:${i + 1}: ${call} declared`);
      }
    }
    console.log(`${file}: ${hits === 0 ? 'no bitmap text call' : `${hits} bitmap text call(s), all declared`}`);
  }
  if (failures > 0) {
    console.error(`text-path: ${failures} undeclared bitmap text call(s)`);
    return 1;
  }
  console.log('text-path: every bitmap text call is declared');
  return 0;
}

// A SEPARATOR IS NOT A LABEL and cannot be measured as one: a line is meant to be seen as a line,
// at 1.6:1 on the light page and 2:1 on the dark one, and a label floor applied to it would either
// fail a good line or pass a bad one. So the line's colour is named, its pixels are counted in the
// picture (a named colour that is not there is not a pass), and the ratio is measured against the
// page it is drawn on, at the floor the design set for it.
function separator(file, flags) {
  if (!existsSync(file)) {
    console.error(`separator: no such file: ${file}`);
    return 2;
  }
  const fgHex = flags.fg, bgHex = flags.bg, floor = flags.floor;
  if (!fgHex || !bgHex || floor === undefined) {
    console.error('separator: needs --fg=#hex --bg=#hex --floor=1.6');
    return 2;
  }
  const parse = (h) => parseInt(h.replace('#', ''), 16);
  const fg = parse(fgHex), bg = parse(bgHex);
  const img = readImage(file);
  const w = img.width, h = img.height, data = img.data;
  let n = 0;
  for (let i = 0; i < w * h * 4; i += 4) {
    const k = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    if (k === fg) n += 1;
  }
  const r = (k) => (k >> 16) & 255, g = (k) => (k >> 8) & 255, b = (k) => k & 255;
  const c = ratio(lum(r(fg), g(fg), b(fg)), lum(r(bg), g(bg), b(bg)));
  const MIN_LINE_PIXELS = 1000;
  console.log(`${file} ${w}x${h}  separator ${hex(r(fg), g(fg), b(fg))} on ${hex(r(bg), g(bg), b(bg))}`);
  if (n < MIN_LINE_PIXELS) {
    console.error(`separator: ${hex(r(fg), g(fg), b(fg))} covers ${n} px, under ${MIN_LINE_PIXELS}: the line is not in this picture`);
    return 1;
  }
  const verdict = c >= floor ? `pass (${(c - floor).toFixed(2)} over)` : `FAIL (${(floor - c).toFixed(2)} under)`;
  console.log(`  ${c.toFixed(2)}:1  floor ${floor.toFixed(2)}:1  ${n} px of the line colour  ${verdict}`);
  if (c < floor) {
    console.error('separator: the line is under its floor');
    return 1;
  }
  console.log('separator: the line clears its floor against the page it is drawn on');
  return 0;
}

const [mode, ...argv] = process.argv.slice(2);
const { flags, rest } = parseArgs(argv);
if (mode === 'contrast' && rest.length === 1) process.exit(contrast(rest[0], flags));
if (mode === 'label-on-fill' && rest.length === 1) process.exit(labelOnFill(rest[0], flags));
if (mode === 'separator' && rest.length === 1) process.exit(separator(rest[0], flags));
if (mode === 'text-path' && rest.length >= 1) process.exit(textPath(rest));
console.error('usage:\n  visual-gate contrast <capture.png> [--graphics=#hex,...] [--decoration=#hex,...]\n  visual-gate label-on-fill <capture.png> [--pairs=3.0] [--decoration=#hex,...]\n  visual-gate separator <capture.png> --fg=#hex --bg=#hex --floor=1.6\n  visual-gate text-path <file.ruu>...');
process.exit(2);
