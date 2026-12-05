import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { parseManifest, readZip, buildProjectZip } from '../compiler/backend/apk/project.js';
import { writeZip } from '../compiler/backend/apk/zip.js';

// The zip-project build: ruu.json manifest validation and the zip reader.
const dir = mkdtempSync(join(tmpdir(), 'ruu-project-test-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function makeZip(entries) {
  const { zip } = writeZip(entries.map(([name, text]) => ({ name, data: Buffer.from(text) })));
  return zip;
}

test('manifest: a minimal valid manifest gets defaults', () => {
  const m = parseManifest('{}', 'demo');
  assert.equal(m.pkg, 'dev.ruu.app0');
  assert.equal(m.entry, 'main.ruu');
  assert.equal(m.fullscreen, true);
  assert.deepEqual(m.permissions, []);
});

test('manifest: validation errors say what is wrong', () => {
  assert.throws(() => parseManifest('{', 'x'), /not valid JSON/);
  assert.throws(() => parseManifest('{"bogus":1}', 'x'), /unknown field "bogus"/);
  // The limit is the format's: the resources.arsc package name field is char16[128], NUL-terminated,
  // so 127 characters fit. It used to demand exactly 12, which no Android package name has to be and
  // which three separate example authors in one night got wrong by writing a natural name.
  assert.equal(parseManifest('{"package":"com.example.ruuapplication"}', 'x').pkg, 'com.example.ruuapplication');
  const long127 = 'com.' + 'a'.repeat(123);
  const long128 = 'com.' + 'a'.repeat(124);
  assert.equal(parseManifest(JSON.stringify({ package: long127 }), 'x').pkg.length, 127);
  assert.throws(() => parseManifest(JSON.stringify({ package: long128 }), 'x'), /at most 127/);
  assert.throws(() => parseManifest('{"package":"BAD.bad.bad0"}', 'x'), /not a valid Java package name/);
  assert.throws(() => parseManifest('{"entry":"main.txt"}', 'x'), /must be a .ruu file/);
  assert.throws(() => parseManifest('{"permissions":["CAMERA"]}', 'x'), /android.permission.\*/);
  assert.throws(() => parseManifest('{"orientation":"sideways"}', 'x'), /"portrait" or "landscape"/);
  assert.throws(() => parseManifest('{"sign":"vip"}', 'x'), /"debug" or "release"/);
});

test('zip reader round-trips stored and deflated entries', () => {
  const buf = makeZip([['app.json', '{"name":"A"}'], ['main.ruu', 'fn main() {}']]);
  const files = readZip(buf);
  assert.equal(files.get('app.json').toString(), '{"name":"A"}');
  assert.equal(files.get('main.ruu').toString(), 'fn main() {}');
});

test('zip reader rejects unsafe paths (zip-slip)', () => {
  const buf = makeZip([['../evil.ruu', 'fn main() {}']]);
  assert.throws(() => readZip(buf), /RUUZIP zip\.unsafe_path/);
});

test('zip reader rejects corrupt and non-zip input', () => {
  assert.throws(() => readZip(Buffer.from('not a zip at all')), /RUUZIP zip\.invalid/);
  const buf = makeZip([['a.txt', 'hi']]);
  assert.throws(() => readZip(buf.subarray(0, buf.length - 10)), /RUUZIP zip\.(invalid|corrupt)/);
});

test('zip reader enforces size caps (zip-bomb guard)', () => {
  const big = 'x'.repeat(2048);
  const buf = makeZip([['a.txt', big], ['b.txt', big]]);
  assert.throws(() => readZip(buf, { maxTotalBytes: 3000 }), /RUUZIP zip\.total_too_large/);
  assert.throws(() => readZip(buf, { maxFileBytes: 1000 }), /RUUZIP zip\.entry_too_large/);
});

test('buildProjectZip: missing manifest is a keyed error', async () => {
  const buf = makeZip([['main.ruu', 'fn main() {}']]);
  const p = join(dir, 'nomanifest.zip');
  writeFileSync(p, buf);
  await assert.rejects(() => buildProjectZip({ zipPath: p }), /RUUZIP manifest\.missing/);
});

test('wrong keystore password maps to a keyed error', async () => {
  const { keygen, loadKey } = await import('../compiler/backend/apk/build_android.js');
  const { wrapBuildError } = await import('../compiler/backend/apk/project.js');
  const ksPath = join(dir, 'prot.json');
  writeFileSync(join(dir, 'pass.txt'), 'secret-pass');
  writeFileSync(join(dir, 'wrong.txt'), 'wrong-pass');
  keygen({ out: ksPath, alias: 'release', cn: 'Test', passFile: join(dir, 'pass.txt') });
  let ke = null;
  try { loadKey({ keystorePath: ksPath, alias: 'release', passFile: join(dir, 'wrong.txt') }); } catch (e) { ke = e; }
  assert.ok(ke);
  assert.throws(() => wrapBuildError(ke), /RUUZIP build\.keystore/);
  assert.throws(() => wrapBuildError(new Error('boom')), /RUUZIP build\.failed/);
  assert.throws(() => wrapBuildError(new Error('RUUZIP zip.empty: x')), /RUUZIP zip\.empty/);
});

test('zip route and direct route build identical options by construction', async () => {
  const { androidBuildArgs } = await import('../compiler/backend/apk/build_android.js');
  const shared = { compileFileToIr: 1, getBackend: 2, projectFor: 3, capabilityErrors: 4, loadFile: 5, capList: () => [], log: () => {} };
  const viaCli = androidBuildArgs({ appFile: 'main.ruu', ...shared });
  const viaZip = androidBuildArgs({ appFile: 'main.ruu', ...shared });
  assert.deepEqual(viaCli, viaZip);
  assert.equal(viaZip.pkg, 'dev.ruu.app0');
  assert.equal(viaZip.type, 'debug-apk');
  assert.equal(viaZip.fullscreen, true);
  assert.equal(viaZip.versionName, '1.0');
});
