#!/usr/bin/env node
// Native conformance: the stdlib namespaces that only the llvm backend can run.
//
//   node conformance/native/run-native.mjs [--keep] [img] [sql]
//
// The main matrix (conformance/run.js) is interpreter-referenced, so it can never cover a
// namespace the interpreter refuses. This runner is the separate command for those. It is
// deliberately NOT part of the matrix and does not touch conformance/MATRIX.md.
//
// The oracle rule: an expectation may not come from the library the binding wraps.
//   img  the harness encodes the PNG itself, so the expected pixels are known by construction,
//        and it truncates a copy so the failure case is known too.
//   sql  the expectations are the documented SQLite semantics of the calls made here (0 is OK,
//        step 1 is a row and 0 is done, column types 1 integer / 2 float / 3 text / 4 blob,
//        changes and last_insert_id are the row this program itself inserted), written out as
//        constants - not read back from sqlite.
//
// A namespace whose vendored archives are missing fails loudly (exit 3) with the build command
// instead of being skipped: a silent skip reads like a pass.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync, copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const CLI = join(ROOT, 'bin', 'ruu.js');
const VENDOR = join(ROOT, 'compiler', 'backend', 'vendor');
const TIMEOUT_MS = 120000;

const args = process.argv.slice(2);
const keep = args.includes('--keep');
const only = args.filter((a) => !a.startsWith('--'));

function sh(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { cwd: opts.cwd ?? ROOT, timeout: TIMEOUT_MS, maxBuffer: 64 << 20, encoding: 'utf8', ...opts });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error ? String(r.error.message) : null };
}

// ---------- PNG encoder (the oracle for img) ----------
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
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(height * (1 + width * 4));
  let o = 0;
  for (let y = 0; y < height; y++) {
    raw[o++] = 0;
    for (let x = 0; x < width; x++) {
      const p = rgba[y * width + x];
      raw[o++] = p[0]; raw[o++] = p[1]; raw[o++] = p[2]; raw[o++] = p[3];
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- TrueType table reader (the oracle for text) ----------
// Reads head/hhea/maxp straight out of the font file; the text expectations come from these
// numbers, not from FreeType.
function ttfTables(file) {
  const b = readFileSync(file);
  const numTables = b.readUInt16BE(4);
  const tables = {};
  for (let i = 0; i < numTables; i++) {
    const o = 12 + i * 16;
    tables[b.toString('latin1', o, o + 4)] = { offset: b.readUInt32BE(o + 8), length: b.readUInt32BE(o + 12) };
  }
  const head = tables.head.offset, hhea = tables.hhea.offset, maxp = tables.maxp.offset;
  return {
    unitsPerEm: b.readUInt16BE(head + 18),
    ascender: b.readInt16BE(hhea + 4),
    descender: b.readInt16BE(hhea + 6),
    lineGap: b.readInt16BE(hhea + 8),
    numGlyphs: b.readUInt16BE(maxp + 4),
  };
}

// 3x2 image, distinct channels, one row with alpha 0 and 128.
const PIXELS = [
  [255, 0, 0, 255], [0, 255, 0, 128], [0, 0, 255, 0],
  [10, 20, 30, 40], [50, 60, 70, 80], [90, 100, 110, 120],
];
const PX = (x, y) => {
  if (x < 0 || y < 0 || x > 2 || y > 1) return 0;
  const [r, g, b, a] = PIXELS[y * 3 + x];
  return r * 0x1000000 + g * 0x10000 + b * 0x100 + a;
};

const NAMESPACES = [
  {
    name: 'img',
    program: 'programs/img_decode.ruu',
    archives: [join(VENDOR, 'stb', 'libstb-host.a')],
    prepare(dir) {
      writeFileSync(join(dir, 'oracle.png'), encodePng(3, 2, PIXELS));
      writeFileSync(join(dir, 'broken.png'), encodePng(3, 2, PIXELS).subarray(0, 40));
    },
    expected: () => [
      'true',
      '3',
      '2',
      ...PIXELS.map((_, i) => String(PX(i % 3, Math.floor(i / 3)))),
      String(PX(3, 0)),
      String(PX(0, 2)),
      'freed',
      'broken 0',
    ],
  },
  {
    name: 'text',
    program: 'programs/text_metrics.ruu',
    archives: ['freetype', 'harfbuzz', 'sheenbidi', 'text'].map((n) => join(VENDOR, n, `lib${n === 'text' ? 'textglue' : n}-host.a`)),
    prepare(dir) {
      copyFileSync(join(ROOT, 'examples', 'kit-demo', 'amiri_subset.ttf'), join(dir, 'font.ttf'));
    },
    // glyph count is exact; the three metrics are the font's own table values scaled to the
    // pixel size, allowed +-1 for the fixed-point rounding the backend may apply.
    check(dir, got) {
      const t = ttfTables(join(dir, 'font.ttf'));
      const at = (px) => (t.ascender * px) / t.unitsPerEm;
      const de = (px) => (t.descender * px) / t.unitsPerEm;
      const he = (px) => ((t.ascender - t.descender + t.lineGap) * px) / t.unitsPerEm;
      const bad = [];
      // docs/STDLIB.md: text positions are 26.6 fixed point, so a pixel value comes back * 64.
      const num = (i, want, tol, what) => {
        const v = Number(got[i]) / 64;
        if (!Number.isFinite(v) || Math.abs(v - want) > tol) bad.push(`  ${what}: want ${want.toFixed(2)} px +-${tol} got ${got[i]} (=${(v || 0).toFixed(2)} px)`);
      };
      if (got[0] !== 'true') bad.push(`  font_load: want true got ${got[0]}`);
      if (Number(got[1]) !== t.numGlyphs) bad.push(`  font_glyphs (maxp numGlyphs): want ${t.numGlyphs} got ${got[1]}`);
      num(2, at(64), 1, 'font_ascent 64 (hhea ascender scaled)');
      num(3, de(64), 1, 'font_descent 64 (hhea descender scaled)');
      num(4, he(64), 1, 'font_height 64 (ascender - descender + lineGap)');
      num(5, at(128), 1, 'font_ascent 128 (linearity)');
      if (got[6] !== 'freed') bad.push(`  font_free: want freed got ${got[6]}`);
      return bad;
    },
  },
  {
    // The native shaper on a real font, which text_metrics does not touch: it loads and measures,
    // it never shapes. The same source is the device probe, so a difference between the two runs
    // is the platform and not the code.
    name: 'text_probe',
    program: 'programs/text_probe.ruu',
    archives: ['freetype', 'harfbuzz', 'sheenbidi', 'text'].map((n) => join(VENDOR, n, `lib${n === 'text' ? 'textglue' : n}-host.a`)),
    prepare(dir) {
      copyFileSync(join(ROOT, 'examples', 'kit-demo', 'amiri_subset.ttf'), join(dir, 'font.ttf'));
    },
    // "سلام" is four code points, so a run that shaped it answers run_len 4 with rtl 1. The
    // clusters are byte offsets into the UTF-8 string and come back in visual order, which for a
    // right-to-left run is strictly descending: 6, 4, 2, 0. A shaper that returned logical order,
    // or that returned the unreordered input, fails here; so does one that answered a single glyph
    // for the whole word, which is what a font without the ligature path does.
    check(dir, got) {
      const t = ttfTables(join(dir, 'font.ttf'));
      const bad = [];
      const field = (k) => {
        const line = got.find((l) => l.startsWith(k + ' '));
        return line ? line.slice(k.length + 1) : '(missing)';
      };
      for (const [k, v] of [['font_load', 'true'], ['shape', 'true'], ['run_len', '4'], ['run_rtl', '1']]) {
        const val = field(k);
        if (val !== v) bad.push(`  ${k}: want ${v} got ${val}`);
      }
      const ng = Number(field('font_glyphs'));
      if (ng !== t.numGlyphs) bad.push(`  font_glyphs (maxp numGlyphs): want ${t.numGlyphs} got ${field('font_glyphs')}`);
      const list = (k) => (field(k) === '(missing)' ? [] : field(k).trim().split(/\s+/).map(Number));
      const cl = list('clusters');
      if (cl.length !== 4 || !cl.every((v, i) => i === 0 || v < cl[i - 1])) bad.push(`  clusters: want four strictly descending byte offsets got ${cl.join(',') || '(none)'}`);
      const gids = list('gids');
      if (gids.length !== 4 || gids.some((x) => !(x > 0))) bad.push(`  gids: want four non-zero glyph ids got ${gids.join(',') || '(none)'}`);
      const adv = list('xadv');
      if (adv.length !== 4 || adv.some((x) => !(x > 0))) bad.push(`  xadv: want four positive advances got ${adv.join(',') || '(none)'}`);
      if (!got.includes('freed')) bad.push('  font_free: the run never printed freed');
      return bad;
    },
  },
  {
    name: 'sql',
    program: 'programs/sql_bind.ruu',
    archives: [join(VENDOR, 'sqlite', 'libsqlite-host.a')],
    prepare() {},
    // documented semantics: bind_* and finalize/close answer 0 (OK); step 1 is a row and 0 is
    // done; column types 1 integer, 2 float, 3 text, 4 blob; one row inserted, so changes 1 and
    // last_insert_id 1; the bound blob "xy" reads back as 7879; a duplicate primary key is refused.
    expected: () => [
      'create ok',
      'bind_text 0', 'bind_float 0', 'bind_bytes 0',
      'step 0',
      'changes 1',
      'rowid 1',
      'finalize 0',
      'select step 1',
      'cols 4',
      'name0 id', 'name1 name', 'name2 score', 'name3 raw',
      'type0 1', 'type1 3', 'type2 2', 'type3 4',
      'int0 1', 'text1 alpha', 'float2 2.5', 'bytes3 7879',
      'next 0',
      'finalize 0',
      'dup refused sql::exec',
      'errmsg non-empty true',
      'close 0',
    ],
  },
];

const picked = NAMESPACES.filter((n) => only.length === 0 || only.includes(n.name));
if (picked.length === 0) {
  console.error(`run-native: no such namespace: ${only.join(', ')} (have ${NAMESPACES.map((n) => n.name).join(', ')})`);
  process.exit(3);
}

let failures = 0;
for (const ns of picked) {
  const missing = ns.archives.filter((a) => !existsSync(a));
  if (missing.length) {
    console.error(`run-native: ${ns.name} needs ${missing.map((m) => m.slice(ROOT.length + 1)).join(', ')} - build it first:`);
    console.error('  RUU_ZIG=/path/to/zig RUU_VENDOR_HOST_ONLY=1 sh compiler/backend/vendor/<name>/build.sh');
    process.exit(3);
  }
  const dir = mkdtempSync(join(tmpdir(), `ruu-native-${ns.name}-`));
  try {
    ns.prepare(dir);
    const build = sh(process.execPath, [CLI, 'build', '--backend=llvm', `--out=${join(dir, 'out')}`, join(HERE, ns.program)]);
    if (build.status !== 0) {
      console.log(`${ns.name}: BUILD-FAILED`);
      console.log((build.stderr + build.stdout).split('\n').slice(0, 12).map((l) => '  ' + l).join('\n'));
      failures++;
      continue;
    }
    const run = sh(join(dir, 'out', 'program'), [], { cwd: dir });
    const got = run.stdout.replace(/\n$/, '').split('\n');
    let want = [];
    let bad = [];
    if (ns.check) {
      bad = ns.check(dir, got);
    } else {
      want = ns.expected();
      for (let i = 0; i < Math.max(want.length, got.length); i++) {
        if (want[i] !== got[i]) bad.push(`  line ${i + 1}: want ${JSON.stringify(want[i] ?? '<missing>')} got ${JSON.stringify(got[i] ?? '<missing>')}`);
      }
    }
    if (run.status !== 0 || bad.length) {
      console.log(`${ns.name}: FAIL (exit ${run.status})`);
      for (const b of bad.slice(0, 12)) console.log(b);
      if (bad.length > 12) console.log(`  ... ${bad.length - 12} more`);
      if (run.stderr.trim()) console.log('  stderr: ' + run.stderr.trim().split('\n').slice(0, 4).join(' | '));
      failures++;
    } else {
      console.log(`${ns.name}: PASS (${ns.check ? got.length : want.length} lines, llvm)`);
    }
  } finally {
    if (!keep) rmSync(dir, { recursive: true, force: true });
    else console.log(`  kept ${dir}`);
  }
}

console.log(failures === 0 ? `run-native: ${picked.length} namespaces PASS` : `run-native: ${failures} of ${picked.length} namespaces FAILED`);
process.exit(failures === 0 ? 0 : 1);
