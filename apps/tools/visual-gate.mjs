// visual-gate: the two measurements a picture has to pass before it goes in front of a person,
// and one on the source.
//
//   node apps/tools/visual-gate.mjs contrast <capture.png> [--graphics=#hex,...] [--decoration=#hex,...]
//   node apps/tools/visual-gate.mjs text-path <file.ruu>...
//
// WHY. Four rounds of "it looks faded / the font is trash" were each fixed where they appeared and
// none was prevented, because nothing measured a picture. These are the two measurements that can
// be made without judging taste:
//
//   contrast    the colour census of the real capture: the dominant colour is the surface, and
//               every other colour that covers a meaningful share of the frame must clear a floor
//               against it - 4.5:1 for text, 3:1 for a meaningful graphic the program names. A
//               colour the program names as decoration is printed and exempt. Every ratio is
//               printed with its margin, so a person sees how close it is rather than a verdict.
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
    const m = /^--(graphics|decoration)=(.*)$/.exec(a);
    if (m) {
      for (const c of m[2].split(',')) if (c.trim()) flags[m[1]].add(norm(c.trim()));
    } else {
      rest.push(a);
    }
  }
  return { flags, rest };
}

function contrast(file, flags) {
  if (!existsSync(file)) {
    console.error(`contrast: no such file: ${file}`);
    return 2;
  }
  const img = decode(readFileSync(file));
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

const [mode, ...argv] = process.argv.slice(2);
const { flags, rest } = parseArgs(argv);
if (mode === 'contrast' && rest.length === 1) process.exit(contrast(rest[0], flags));
if (mode === 'text-path' && rest.length >= 1) process.exit(textPath(rest));
console.error('usage:\n  visual-gate contrast <capture.png> [--graphics=#hex,...] [--decoration=#hex,...]\n  visual-gate text-path <file.ruu>...');
process.exit(2);
