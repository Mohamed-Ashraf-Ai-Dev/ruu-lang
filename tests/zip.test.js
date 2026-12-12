// zip:: (import zip): gzip, zlib, raw deflate and zip archives over the vendored miniz.
//
// What this file is for, in order of what it would catch:
//   - the fixture is REAL. The gzip blob in examples/zip/gunzip.ruu and the zip in
//     tests/zip/archive.ruu were produced by GNU gzip and Info-ZIP's zip; the first test decodes
//     the gzip with node's own zlib and the second reads the zip's entries with miniz. A fixture
//     that was quietly replaced by our own output would fail here.
//   - the example's output is the expected text, on the host and on wasm, and the two are equal.
//   - the compressed bytes are byte-identical between the host and wasm builds: miniz is the same
//     C on both and MINIZ_NO_TIME keeps the clock out of the header, so this is a comparison of
//     bytes, not of behaviour. On Android the same binary is the same C again; the device test
//     (tools/device-tests-zip.sh) holds that column.
//   - the error codes a program matches on: a truncated stream answers zip::truncated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const example = new URL('../examples/zip/gunzip.ruu', import.meta.url).pathname;
const bytesSrc = new URL('./zip/bytes.ruu', import.meta.url).pathname;
const archiveSrc = new URL('./zip/archive.ruu', import.meta.url).pathname;
const checksumsSrc = new URL('./zip/checksums.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-zip-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const TEXT = 'Ruu gzip interop: the quick brown fox jumps over the lazy dog.\n' +
             'Second line with Arabic: مرحبا بالعالم\n';

// The same blob examples/zip/gunzip.ruu carries, read out of the example so the two can never
// drift: one source of truth for "this is a real gzip stream".
const BLOB_HEX = (() => {
  const src = readFileSync(example, 'utf8');
  const m = src.match(/const BLOB: string = "([0-9a-f]+)"/);
  assert.ok(m, 'examples/zip/gunzip.ruu no longer carries a BLOB string');
  return m[1];
})();

// Runs one program on one backend and returns its stdout, asserting it built and exited 0.
function run(backend, src, name) {
  const out = join(dir, name);
  const env = { ...process.env, RUU_ZIG: ZIG ?? '' };
  const b = spawnSync(process.execPath, [ruu, 'build', src, `--backend=${backend}`, `--out=${out}`], { env, encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `${backend} build failed:\n${b.stdout}\n${b.stderr}`);
  const entry = backend === 'wasm' ? join(out, 'program.mjs') : join(out, 'program');
  // The llvm artifact is a native executable; the wasm one is a node harness that runs program.wasm.
  const r = backend === 'wasm'
    ? spawnSync(process.execPath, [entry], { env, encoding: 'utf8', timeout: 120000 })
    : spawnSync(entry, [], { env, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, `${backend} run failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

// The interpreter and the js backend are not what run() drives (it builds a native or wasm
// artifact), and the checksums have to agree there too: node's zlib is a different deflate, but the
// two checksums are fixed arithmetic.
function runJs(backend, src, name) {
  const out = join(dir, name);
  const env = { ...process.env, RUU_ZIG: ZIG ?? '' };
  if (backend === 'interp') {
    const r = spawnSync(process.execPath, [ruu, 'run', src], { env, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, `interpreter run failed:\n${r.stdout}\n${r.stderr}`);
    return r.stdout;
  }
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=js', `--out=${out}`], { env, encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `js build failed:\n${b.stdout}\n${b.stderr}`);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { env, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, `js run failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

test('zip: the example\'s blob is a real gzip stream, decoded by node zlib', () => {
  const text = gunzipSync(Buffer.from(BLOB_HEX, 'hex')).toString('utf8');
  assert.equal(text, TEXT);
});

test('zip: the example gunzips it, round-trips, and refuses a truncated stream', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const host = run('llvm', example, 'ex-llvm');
  const expected =
    'gzip bytes 127\n' +
    'text bytes 102\n' +
    'sha256 8d988046e50a1215fcb147296d3789e9b81f05e0508bee9022dccfc75326286a\n' +
    'is the expected text true\n' +
    'roundtrip level 6 true\n' +
    'roundtrip level 9 true\n' +
    'truncated -> zip::truncated\n';
  assert.equal(host, expected);
  assert.equal(run('wasm', example, 'ex-wasm'), expected, 'wasm output differs from the host');
});

// The published check values, on every backend: crc32("123456789") = 3421780262 and
// adler32("123456789") = 152961502 are what the algorithms' own definitions say, so this compares our
// arithmetic against the world rather than against our own output. Unlike a compressed buffer, a
// checksum is not an encoder's choice, so all four backends must answer the same numbers.
test('zip: crc32 and adler32 are the published check values, on all four backends', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const expected =
    'crc32 123456789 3421780262\n' +
    'adler32 123456789 152961502\n' +
    'crc32 empty 0\n' +
    'adler32 empty 1\n' +
    'crc32 fox 3456913684\n' +
    'adler32 fox 1631326202\n';
  assert.equal(runJs('interp', checksumsSrc, 'chk-interp'), expected, 'interpreter');
  assert.equal(runJs('js', checksumsSrc, 'chk-js'), expected, 'js');
  assert.equal(run('llvm', checksumsSrc, 'chk-llvm'), expected, 'llvm');
  assert.equal(run('wasm', checksumsSrc, 'chk-wasm'), expected, 'wasm');
});

test('zip: the compressed bytes are identical on the host and on wasm', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const host = run('llvm', bytesSrc, 'bytes-llvm');
  const wasm = run('wasm', bytesSrc, 'bytes-wasm');
  assert.equal(wasm, host);
  // A gzip header with no clock in it: 1f 8b 08 00 00000000, then XFL 00 and OS 03.
  assert.ok(host.includes('gz6 1f8b0800000000000003'), host.split('\n')[0]);
  assert.ok(host.includes('zip 504b0304'), 'the archive does not start with a local file header');
});

test('zip: a real Info-ZIP archive reads, and one we write reads back', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const out = run('llvm', archiveSrc, 'archive');
  assert.equal(out,
    'real count 2\n' +
    'real entry z1.txt 6\n' +
    'real entry z2.txt 15\n' +
    'real z1.txt alpha\n\n' +
    'real missing -1\n' +
    'made magic true\n' +
    'made count 2\n' +
    'made names one.txt two.bin\n' +
    'made two second\n');
});

// The interpreter runs the five stream functions on node's zlib, so the example's output there is
// the same text the native backends print. This is the test that says so: a refusal replaced by an
// implementation has to be pinned by the behaviour that replaced it, not by deleting the old test.
test('zip: the interpreter decompresses too, with the same output as the native backends', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const host = run('llvm', example, 'ex-llvm-for-interp');
  const r = spawnSync(process.execPath, [ruu, 'run', example], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, host, 'the interpreter output differs from the host build');
  assert.ok(!r.stderr.includes('internal error'), r.stderr);
});

test('zip: the js backend decompresses too, with the same output as the native backends', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const host = run('llvm', example, 'ex-llvm-for-js');
  const out = join(dir, 'js-example');
  const b = spawnSync(process.execPath, [ruu, 'build', example, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 120000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, host, 'the js backend output differs from the host build');
});

// What is still not there, pinned so it cannot quietly become a wrong answer: the archive calls
// need miniz's central-directory reader, which the interpreter and the js backend do not have.
test('zip: the archive calls answer Err(zip::unsupported_backend) on the interpreter and the js backend', () => {
  const refusalSrc = new URL('./zip/archive_refusal.ruu', import.meta.url).pathname;
  const r = spawnSync(process.execPath, [ruu, 'run', refusalSrc], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'open -> zip::unsupported_backend\n');
  const out = join(dir, 'js-refusal');
  const b = spawnSync(process.execPath, [ruu, 'build', refusalSrc, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 120000 });
  assert.equal(b.status, 0, b.stderr);
  const j = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 60000 });
  assert.equal(j.status, 0, j.stderr);
  assert.equal(j.stdout, 'open -> zip::unsupported_backend\n');
});
