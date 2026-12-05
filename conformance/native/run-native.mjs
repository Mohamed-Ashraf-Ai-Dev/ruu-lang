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
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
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
    const want = ns.expected();
    const got = run.stdout.replace(/\n$/, '').split('\n');
    const bad = [];
    for (let i = 0; i < Math.max(want.length, got.length); i++) {
      if (want[i] !== got[i]) bad.push(`  line ${i + 1}: want ${JSON.stringify(want[i] ?? '<missing>')} got ${JSON.stringify(got[i] ?? '<missing>')}`);
    }
    if (run.status !== 0 || bad.length) {
      console.log(`${ns.name}: FAIL (exit ${run.status})`);
      for (const b of bad.slice(0, 12)) console.log(b);
      if (bad.length > 12) console.log(`  ... ${bad.length - 12} more`);
      if (run.stderr.trim()) console.log('  stderr: ' + run.stderr.trim().split('\n').slice(0, 4).join(' | '));
      failures++;
    } else {
      console.log(`${ns.name}: PASS (${want.length} lines, llvm)`);
    }
  } finally {
    if (!keep) rmSync(dir, { recursive: true, force: true });
    else console.log(`  kept ${dir}`);
  }
}

console.log(failures === 0 ? `run-native: ${picked.length} namespaces PASS` : `run-native: ${failures} of ${picked.length} namespaces FAILED`);
process.exit(failures === 0 ? 0 : 1);
