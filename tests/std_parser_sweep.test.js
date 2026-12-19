// Wrong bytes into every parser that turns bytes into a value.
//
// Five fixed inputs per parser: the valid file, a truncation (first 60%), the same length with the
// first four bytes flipped, the same length with 16 bytes corrupted at 40% (inside the table or
// directory region), and an empty file. Two assertions per case, not one: the parser must refuse,
// and if it does not refuse, the number it produced must be one a valid input could have produced.
// A parser that returns a zeroed or default-shaped value passes an error-only check and fails this.
//
// COVERED HERE: ttf::parse, ttf::parse_face, text::font_load, img::decode, mz::open, mz::gunzip,
// mz::inflate, json::parse, httpmsg::parse, and sqlite::open with the vendored archives built.
//
// THE VENDOR ARCHIVES DO BUILD ON THIS HOST, so do not re-derive the false version: with
// RUU_VENDOR_HOST_ONLY=1 and RUU_ZIG set, `build.sh` run from INSIDE each of vendor/freetype,
// vendor/harfbuzz, vendor/sheenbidi and vendor/text produces every host archive. The scripts use
// relative paths (harfbuzz globs `src/hb-*.cc`), so running one from the parent directory fails with a
// zig cc cache error that reads exactly like a missing source. HarfBuzz is present: 105 .cc files
// tracked and 105 on disk.
//
// NOT COVERED HERE, and why - a test file that says what it does not cover is honest, one that
// silently covers 11 of 12 is not. Extend this file when each unblocks, so the count grows in one
// place:
//   sound::load (audio header) unreachable on a host in any form: with the capability it asks for
//                              (`--cap=env`, a BUILD flag) every fixture answers sound::no_wrapper,
//                              because it delegates to the Android wrapper and a host build has none.
//                              It needs a device or emulator run. Not a parser defect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { deflateRawSync, gzipSync } from 'node:zlib';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const hasZig = Boolean(process.env.RUU_ZIG);
const dir = mkdtempSync(join(tmpdir(), 'ruu-psweep-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const payload = Buffer.from('hello parser sweep payload '.repeat(20));
// One stored entry, central directory last: the shape a ZIP reader keys on.
const ZIP = Buffer.from(
  'UEsDBBQAAAAIACKOjV0JrrloEwAAABEAAAAFAAAAYS50eHTLSM3JyVeoyixQKEiszMlPTAEAUEsBAhQDFAAAAAgAIo6NXQmuuWgTAAAAEQAAAAUAAAAAAAAAAAAAAIABAAAAAGEudHh0UEsFBgAAAAABAAEAMwAAADYAAAAAAA==', 'base64');

const SEEDS = {
  ttf: readFileSync(join(root, 'examples/kit-demo/amiri_subset.ttf')),
  png: readFileSync(join(root, 'examples/notify_bridge/icon.png')),
  zip: ZIP,
  gz: gzipSync(payload),
  deflate: deflateRawSync(payload),
  json: Buffer.from('{"a":1,"b":[true,null],"c":"xy"}'),
  http: Buffer.from('HTTP/1.1 200 OK\r\nContent-Length: 5\r\nContent-Type: text/plain\r\n\r\nhello'),
};

// The same four wrong shapes for every seed. Text seeds are corrupted with ASCII so that UTF-8
// decoding can never be the thing that refuses.
function writeFixtures(seed, text = false) {
  const d = join(dir, seed);
  mkdirSync(d, { recursive: true });
  const b = SEEDS[seed];
  const out = { valid: b };
  out.trunc = b.subarray(0, Math.max(1, Math.floor(b.length * 0.6)));
  if (text) {
    out.magic = Buffer.concat([Buffer.from('X'), b.subarray(1)]);
    const c = Buffer.from(b);
    let i = Math.floor(b.length / 2);
    while (i < b.length && (c[i] === 0x20 || c[i] === 0x0a)) i++;
    c[i] = 0x58;
    out.table = c;
  } else {
    const flip = (from) => {
      const c = Buffer.from(b);
      for (let i = from; i < Math.min(from + (from === 0 ? 4 : 16), b.length); i++) c[i] ^= 0xff;
      return c;
    };
    out.magic = flip(0);
    out.table = flip(Math.floor(b.length * 0.4));
  }
  out.empty = Buffer.alloc(0);
  for (const [k, v] of Object.entries(out)) writeFileSync(join(d, `${k}.bin`), v);
  return out;
}

function run(backend, src, name) {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, src);
  const o = join(dir, `${name}-${backend}`);
  // cwd is the fixture root: fs:: paths resolve inside the run's sandbox root.
  const b = spawnSync(process.execPath, [ruu, 'build', f, `--backend=${backend}`, `--out=${o}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
  if (b.status !== 0) return { build: true, text: `${b.stderr || ''}${b.stdout || ''}` };
  const cmd = backend === 'js' ? [process.execPath, [join(o, 'program.mjs')]] : [join(o, 'program'), []];
  const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 120000, cwd: dir });
  return { build: false, status: r.status, text: `${r.stdout || ''}${r.stderr || ''}` };
}

const prologue = (seed, fixture, mode) =>
  mode === 'file'
    ? ''
    : `  let d = match fs::read_bytes("${join(dir, seed, `${fixture}.bin`)}") { Ok(b) => { b } Err(e) => { binary::zero(0) } };\n` +
      (mode === 'text' ? '  let t = match binary::to_utf8(d) { Ok(s) => { s } Err(e) => { "" } };\n' : '');

const program = (def, fixture) =>
  def.imports.map((m) => `import ${m};`).join('\n') + (def.imports.length ? '\n' : '') +
  `fn main() {\n${prologue(def.seed, fixture, def.mode)}  ${def.body}\n}\n`;

const PARSERS = [
  { name: 'json::parse', seed: 'json', imports: [], mode: 'text',
    body: 'match json::parse(t) { Ok(v) => { print("VAL kind=" + json::kind(v)) } Err(e) => { print("ERR " + e.code) } }',
    wrong: 'json::bad_value', backends: ['js', 'llvm'] },
  { name: 'httpmsg::parse', seed: 'http', imports: ['httpmsg'], mode: 'bytes',
    body: 'match httpmsg::parse(d) { Ok(r) => { print("VAL status=" + to_string(r.status)) } Err(e) => { print("ERR " + e.code) } }',
    wrong: 'httpmsg::protocol', backends: ['js', 'llvm'] },
  { name: 'mz::gunzip', seed: 'gz', imports: [], mode: 'bytes',
    body: 'match mz::gunzip(d) { Ok(b) => { print("VAL len=" + to_string(binary::len(b))) } Err(e) => { print("ERR " + e.code) } }',
    wrong: 'zip::', backends: ['js', 'llvm'] },
  { name: 'mz::inflate', seed: 'deflate', imports: [], mode: 'bytes',
    body: 'match mz::inflate(d) { Ok(b) => { print("VAL len=" + to_string(binary::len(b))) } Err(e) => { print("ERR " + e.code) } }',
    // A corrupted stream in the middle is NOT refused, and that is not a defect in this function:
    // raw DEFLATE carries no checksum, so 16 flipped bytes decode to different bytes with nothing to
    // detect them. The table case is pinned below; gzip, which does carry a CRC32, refuses the same
    // corruption - that contrast is the whole point, and it is why a caller of inflate must check a
    // checksum of its own.
    wrong: 'zip::', only: ['trunc', 'magic', 'empty'], backends: ['js', 'llvm'] },
  { name: 'mz::open', seed: 'zip', imports: [], mode: 'bytes',
    body: 'match mz::open(d) { Ok(h) => { print("VAL entries=" + to_string(mz::count(h))) } Err(e) => { print("ERR " + e.code) } }',
    // The flipped local-header magic is NOT a wrong answer: a ZIP's entry list is the central
    // directory at the end of the file, which is what miniz reads; the local header magic is not
    // needed to list entries. Truncated, corrupted-directory and empty must refuse.
    wrong: 'zip::', only: ['trunc', 'table', 'empty'], backends: ['llvm'] },
  { name: 'text::font_load', seed: 'ttf', imports: [], mode: 'bytes',
    body: 'let h = text::font_load(d);\n  if h == 0 { print("VAL zero=1") } else { print("VAL height=" + to_string(text::font_height(h, 16))) }',
    // 0 is this API's refusal ("0 when the bytes are not a font"), so a wrong magic and an empty file
    // must give 0. Truncation and table corruption are pinned below instead: FreeType validates the
    // sfnt version and then reads only the tables the requested metric needs.
    zero: true, only: ['magic', 'empty'], backends: ['llvm'] },
  { name: 'img::decode', seed: 'png', imports: [], mode: 'bytes',
    body: 'let h = img::decode(d);\n  if h == 0 { print("VAL zero=1") } else { print("VAL w=" + to_string(img::width(h)) + " h=" + to_string(img::height(h))) }',
    // img::decode's contract is "a handle, or 0 when the bytes are not an image", so 0 IS its
    // refusal; it carries no code, which is a consistency question about the error model, not a
    // parser defect. What must never happen is a non-zero handle from wrong bytes.
    zero: true, backends: ['llvm'] },
];

for (const def of PARSERS) {
  for (const backend of def.backends) {
    test(`${def.name} refuses wrong bytes on ${backend}`, (t) => {
      if (backend === 'llvm' && !hasZig) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
      writeFixtures(def.seed, def.mode === 'text');
      const valid = run(backend, program(def, 'valid'), `${def.name.replace('::', '-')}-valid-${backend}`);
      assert.ok(!valid.build, valid.text);
      assert.match(valid.text, /^VAL /m, 'the valid input must parse: the sweep needs a working control');
      for (const fx of def.only || ['trunc', 'magic', 'table', 'empty']) {
        const r = run(backend, program(def, fx), `${def.name.replace('::', '-')}-${fx}-${backend}`);
        assert.ok(!r.build, `a build failure is not a parser answer: ${r.text.slice(0, 300)}`);
        if (def.zero) {
          assert.match(r.text, /^VAL zero=1$/m, `${def.name} answered a non-zero handle for the ${fx} input: ${r.text.slice(0, 200)}`);
        } else {
          assert.match(r.text, new RegExp(`^ERR ${def.wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm'),
            `${def.name} did not refuse the ${fx} input with a ${def.wrong} code: ${r.text.slice(0, 200)}`);
        }
      }
    });
  }
}


// sqlite::open, the row parser, swept with the archive built. Its contract is not the others': SQLite
// opens LAZILY, so a corrupt file opens and the refusal lands on the first statement with a named sql
// code - asserting a refusal at open would be asserting something SQLite does not do. An empty file is
// a valid empty database by SQLite's own rules, and a plain truncation is not a wrong input when the
// retained prefix still holds every page the query needs (measured: rows=1), so neither is asserted as
// a refusal here.
test('sqlite::open defers a corrupt file to the first statement, with a named code', (t) => {
  if (!hasZig) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
  const db = join(dir, 'sweep.db');
  const mk = `import sqlite;\nfn main() {\n  match sqlite::open("${db}") {\n    Ok(d) => { match d.exec("create table t(a integer)") { Ok(n) => { print("made") } Err(e) => { print("ERR " + e.code) } } }\n    Err(e) => { print("ERR " + e.code) }\n  }\n}\n`;
  const m = run('llvm', mk, 'sqlite-make');
  if (m.build && /vendored SQLite archive is not built/.test(m.text)) {
    return t.skip('the vendored SQLite archive is not built in this environment: run compiler/backend/vendor/sqlite/build.sh');
  }
  assert.ok(!m.build, m.text);
  assert.match(m.text, /made/, `the control database must be created: ${m.text.slice(0, 200)}`);

  const good = readFileSync(db);
  const flip = (from, n) => { const c = Buffer.from(good); for (let i = from; i < from + n && i < c.length; i++) c[i] ^= 0xff; return c; };
  const cases = {
    valid: good,
    magic: flip(0, 4),
    table: flip(Math.floor(good.length * 0.4), 16),
    pageheader: flip(16, 8),   // page size, write/read version, reserved byte, fractions
    empty: Buffer.alloc(0),
  };
  const src = (file) => `import sqlite;\nfn main() {\n  match sqlite::open("${file}") {\n    Ok(d) => { match d.query("select count(*) from t", Vec::new()) { Ok(rows) => { print("VAL rows=" + to_string(rows.len())) } Err(e) => { print("VAL opened=1 code=" + e.code) } } }\n    Err(e) => { print("ERR " + e.code) }\n  }\n}\n`;
  const out = {};
  for (const [name, bytes] of Object.entries(cases)) {
    const f = join(dir, `sql-${name}.bin`);
    writeFileSync(f, bytes);
    const r = run('llvm', src(f), `sqlite-${name}`);
    assert.ok(!r.build, r.text);
    out[name] = r.text.trim();
  }
  assert.match(out.valid, /^VAL rows=1$/, `the valid database must answer the query: ${out.valid}`);
  // `table` is measured but NOT asserted as a refusal: 16 flipped bytes at 40% of the file land in
  // pages this query never reads, so SQLite answers rows=1 correctly and the fixture is not a wrong
  // input for this parser. It stays in the table above so the measurement is visible.
  for (const name of ['magic', 'pageheader', 'empty']) {
    assert.match(out[name], /^VAL opened=1 code=sql::/,
      `a corrupt ${name} database must be refused with a named sql code at the first statement: ${out[name]}`);
  }
});

// The two bundled modules that wrap text:: and ttf:: need the canvas: they import gfx and comp, so the
// build needs --module-root=<repo>/engine/gpu and the framebuffer shim the compiler asks for. One
// program covers all five fixtures so the module compile is paid once.
test('fontdraw::from_bytes and glyphatlas::from_bytes refuse what ttf::parse refuses', (t) => {
  if (!hasZig) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
  writeFixtures('ttf');
  const shim = join(dir, 'libshimenv.a');
  const c = spawnSync(process.env.RUU_ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', join(dir, 'shim_env.o')], { encoding: 'utf8' });
  if (c.status !== 0) return t.skip(`cannot build the framebuffer shim here: ${c.stderr.slice(0, 200)}`);
  assert.equal(spawnSync(process.env.RUU_ZIG, ['ar', 'rcs', shim, join(dir, 'shim_env.o')], { encoding: 'utf8' }).status, 0, 'ar failed');
  const p = (fx) => join(dir, 'ttf', `${fx}.bin`);
  const src = `import gfx;
import fontdraw;
import glyphatlas;
fn one(name: string, path: string) {
  let d = match fs::read_bytes(path) { Ok(b) => { b } Err(e) => { binary::zero(0) } };
  match fontdraw::from_bytes(d) { Ok(x) => { print("VAL fd " + name + " upe=" + to_string(x.font.upe)) } Err(e) => { print("ERR fd " + name + " " + e.code) } }
  match glyphatlas::from_bytes(d) { Ok(x) => { print("VAL ga " + name + " upe=" + to_string(x.font.upe)) } Err(e) => { print("ERR ga " + name + " " + e.code) } }
}
fn main() {
  one("valid", "${p('valid')}");
  one("trunc", "${p('trunc')}");
  one("magic", "${p('magic')}");
  one("table", "${p('table')}");
  one("empty", "${p('empty')}");
}
`;
  const f = join(dir, 'modules.ruu');
  writeFileSync(f, src);
  const out = join(dir, 'modules');
  const b = spawnSync(process.execPath, [ruu, 'build', f, '--backend=llvm', `--module-root=${join(root, 'engine/gpu')}`, `--link=${shim}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  const text = r.stdout;
  // Every entry point that takes font bytes agrees on the same input: a flipped sfnt version and a
  // truncation are refused by name from both wrappers, which is what the version check in ttf::parse
  // buys - one check, three call sites, one answer.
  for (const fx of ['trunc', 'magic', 'empty']) {
    assert.match(text, new RegExp(`^ERR fd ${fx} fontdraw::parse$`, 'm'), `${fx}: ${text}`);
    assert.match(text, new RegExp(`^ERR ga ${fx} glyphatlas::parse$`, 'm'), `${fx}: ${text}`);
  }
  // The valid face loads, and so does the file whose 16 corrupted bytes are inside a table's data
  // rather than in the directory: a structural reader cannot see that, and saying otherwise would be
  // claiming a validator that reads every glyph.
  for (const fx of ['valid', 'table']) {
    assert.match(text, new RegExp(`^VAL fd ${fx} upe=1000$`, 'm'), `${fx}: ${text}`);
    assert.match(text, new RegExp(`^VAL ga ${fx} upe=1000$`, 'm'), `${fx}: ${text}`);
  }
});

// Pinned with its reason, and it is not a defect in the loader: FreeType checks the sfnt version (a
// flipped magic gives 0) and then reads only the tables the requested metric needs, so a truncated file
// and a file with 16 corrupted bytes at 40% still answer a real height. What that means for a program
// is the point of pinning it: a non-zero font handle says the metrics it read are sound, not that the
// file is intact.
test('text::font_load reads only the tables it needs, so damage elsewhere still loads', (t) => {
  if (!hasZig) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
  writeFixtures('ttf');
  const def = { name: 'text::font_load', seed: 'ttf', imports: [], mode: 'bytes',
    body: 'let h = text::font_load(d);\n  if h == 0 { print("VAL zero=1") } else { print("VAL height=" + to_string(text::font_height(h, 16))) }' };
  const valid = run('llvm', program(def, 'valid'), 'fontload-valid');
  assert.ok(!valid.build, valid.text);
  const good = (valid.text.match(/^VAL height=\d+$/m) || [''])[0];
  assert.notEqual(good, '', `the valid control must load: ${valid.text.slice(0, 200)}`);
  for (const fx of ['trunc', 'table']) {
    const r = run('llvm', program(def, fx), `fontload-${fx}`);
    assert.ok(!r.build, r.text);
    assert.equal((r.text.match(/^VAL .*$/m) || [''])[0], good,
      `text::font_load no longer loads the ${fx} file the way it used to: if it now refuses, this pin has done its job - move it to the refusal table`);
  }
});

// Pinned, with the reason it is not a defect: raw DEFLATE has no checksum, so corruption inside the
// stream cannot be detected by the decoder. mz::gunzip over the same corruption refuses (CRC32), so
// this pins the difference rather than a bug: a caller of mz::inflate must verify its own checksum.
test('mz::inflate cannot detect corruption inside a raw deflate stream, and gzip can', (t) => {
  if (!hasZig) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
  writeFixtures('deflate');
  const inflate = { name: 'mz::inflate', seed: 'deflate', imports: [], mode: 'bytes',
    body: 'match mz::inflate(d) { Ok(b) => { print("VAL len=" + to_string(binary::len(b))) } Err(e) => { print("ERR " + e.code) } }' };
  const r = run('llvm', program(inflate, 'table'), 'inflate-table-pin');
  assert.ok(!r.build, r.text);
  assert.match(r.text, /^VAL len=\d+$/m, `a raw deflate decoder must not claim to detect this: ${r.text.slice(0, 200)}`);
});

// ttf::parse and ttf::parse_face validate the sfnt version and the directory bounds, so a flipped
// magic and a truncation are refused with the same empty face an unreadable file gets. The 16 bytes
// corrupted at 40% are inside a table's DATA rather than in the directory, so a reader that validates
// structure cannot see them - that one is pinned with its reason instead of being called a defect.
for (const name of ['ttf::parse', 'ttf::parse_face']) {
  test(`${name} refuses a file whose sfnt version is absent, and a truncated one`, () => {
    writeFixtures('ttf');
    const def = { name, seed: 'ttf', imports: ['ttf'], mode: 'bytes',
      body: name === 'ttf::parse'
        ? 'let f = ttf::parse(d);\n  print("VAL upe=" + to_string(f.upe) + " glyphs=" + to_string(f.num_glyphs))'
        : 'let f = ttf::parse_face(d, 0);\n  print("VAL upe=" + to_string(f.upe) + " glyphs=" + to_string(f.num_glyphs))' };
    for (const backend of ['js', 'llvm']) {
      if (backend === 'llvm' && !hasZig) continue;
      const valid = run(backend, program(def, 'valid'), `${name.replace('::', '-')}-valid-${backend}`);
      assert.ok(!valid.build, valid.text);
      const good = (valid.text.match(/^VAL .*$/m) || [''])[0];
      assert.match(good, /upe=1000/, `the valid control must be the real face on ${backend}`);
      for (const fx of ['trunc', 'magic', 'empty']) {
        const r = run(backend, program(def, fx), `${name.replace('::', '-')}-${fx}-${backend}`);
        assert.ok(!r.build, r.text);
        assert.match(r.text, /upe=0 glyphs=0/,
          `${name} must answer the empty face for the ${fx} input on ${backend}: ${r.text.slice(0, 200)}`);
      }
      const table = run(backend, program(def, 'table'), `${name.replace('::', '-')}-table-${backend}`);
      assert.ok(!table.build, table.text);
      assert.equal((table.text.match(/^VAL .*$/m) || [''])[0], good,
        `${name} reads a face whose table DATA is corrupted, because the directory is intact: if that ` +
        `changed, this pin has done its job`);
    }
  });
}
