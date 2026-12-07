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

// A zip whose entries are deflated and whose headers lie about the size: `declared` goes in the
// central directory, while the stream inflates to `real` bytes. This is the shape a zip bomb has:
// a tiny declared size that passes every header check, and a stream that expands far past it.
// entries: [{ name, real, declared }]
function lyingZip(entries) {
  const parts = [];
  const central = [];
  let off = 0;
  for (const e of entries) {
    const payload = deflateRawSync(Buffer.alloc(e.real, 0x61), { level: 9 });
    const nb = Buffer.from(e.name, 'utf8');
    const lh = Buffer.alloc(30 + nb.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8);                     // deflate
    lh.writeUInt32LE(0, 14);                    // crc32 (the reader does not check it)
    lh.writeUInt32LE(payload.length, 18);       // csize: true
    lh.writeUInt32LE(e.declared, 22);           // usize: the lie
    lh.writeUInt16LE(nb.length, 26);
    nb.copy(lh, 30);
    const cd = Buffer.alloc(46 + nb.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);                    // deflate
    cd.writeUInt32LE(payload.length, 20);       // csize: true
    cd.writeUInt32LE(e.declared, 24);           // usize: the lie the reader trusted
    cd.writeUInt16LE(nb.length, 28);
    cd.writeUInt32LE(off, 42);                  // local header offset
    nb.copy(cd, 46);
    parts.push(lh, payload);
    central.push(cd);
    off += lh.length + payload.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cdBuf, eocd]);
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
  // The package rule is Android's, and the table lives in the test that pins it: see
  // 'manifest: the package rule is Android's, not ours' below.
  assert.throws(() => parseManifest('{"package":"dev..ruu"}', 'x'), /empty segment/);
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

test('zip reader caps what inflate produces, not what the header declares (zip bomb)', () => {
  // 1,048,576 bytes of 'a' deflated to 1,047 bytes, in an entry whose header says 10 bytes.
  // The declared size passes every header check; the old reader inflated all 1 MiB anyway and
  // returned it, and at the default limits a 261,031-byte zip returned 268,435,456 bytes.
  const buf = lyingZip([{ name: 'main.ruu', real: 1024 * 1024, declared: 10 }]);
  assert.ok(buf.length < 4096, `the whole bomb is ${buf.length} bytes`);
  assert.throws(() => readZip(buf, { maxFileBytes: 4096 }), (e) => {
    assert.match(e.message, /^RUUZIP zip\.entry_too_large: file 'main\.ruu' inflates past the 4096-byte limit on one file/);
    assert.match(e.message, /header declares 10 bytes/);
    return true;
  });
});

test('zip reader counts produced bytes against the total budget', () => {
  // Entry one is honest: 524,288 declared, 524,288 produced. Entry two declares 10 bytes and
  // produces 524,288, so the two headers add up to 524,298 declared bytes and 1,048,576 real ones.
  // A 786,432-byte budget leaves entry two 262,144 bytes of room, and only the bytes that came
  // out can see that: the declared sum sits comfortably under the budget.
  const buf = lyingZip([
    { name: 'a.bin', real: 512 * 1024, declared: 512 * 1024 },
    { name: 'b.bin', real: 512 * 1024, declared: 10 },
  ]);
  assert.throws(() => readZip(buf, { maxFileBytes: 1024 * 1024, maxTotalBytes: 768 * 1024 }), /RUUZIP zip\.total_too_large/);
  // The same two files, honestly declared, read under the same per-file limit when the total
  // budget is honest about them too.
  const files = readZip(lyingZip([
    { name: 'a.bin', real: 512 * 1024, declared: 512 * 1024 },
    { name: 'b.bin', real: 512 * 1024, declared: 512 * 1024 },
  ]), { maxFileBytes: 1024 * 1024, maxTotalBytes: 2 * 1024 * 1024 });
  assert.equal(files.get('a.bin').length + files.get('b.bin').length, 1024 * 1024);
});

test('zip reader refuses an entry whose header and data disagree', () => {
  // 5,000 bytes of data under a 10-byte header: small enough to fit every limit, so the only
  // thing wrong with it is that the zip contradicts itself.
  assert.throws(() => readZip(lyingZip([{ name: 'main.ruu', real: 5000, declared: 10 }])), /RUUZIP zip\.size_mismatch: file 'main\.ruu' says it is 10 bytes but holds 5000/);
});

test('zip reader still reads an honest deflated entry', () => {
  const buf = lyingZip([{ name: 'main.ruu', real: 5000, declared: 5000 }]);
  const files = readZip(buf);
  assert.equal(files.get('main.ruu').length, 5000);
  assert.equal(files.get('main.ruu')[4999], 0x61);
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

// The package name rule, as Android actually has it. This test is the table: every accepted case and
// every refused case, so a rule that drifts (it demanded exactly 12 characters once, which refused
// dev.ruu.atlas at 13) fails here instead of on an example author's build.
test('manifest: the package rule is Android\'s, not ours', () => {
  const ok = [
    'dev.ruu.atlas',            // 13 characters: the name the 12-character rule refused
    'com.example.myapp',
    'a.b',
    'com.example.app2',
    'com.example.my_app',       // underscore: allowed by the platform, discouraged by convention
    'com.' + 'x'.repeat(195),   // 199 characters, under Android's 255
  ];
  for (const pkg of ok) assert.equal(parseManifest(JSON.stringify({ package: pkg }), 'x').pkg, pkg, `${pkg} is accepted`);

  const refused = [
    ['dev..ruu', /empty segment 2/],
    ['dev.1ruu', /segment 2 \('1ruu'\) starts with '1'/],
    ['.dev.ruu', /empty segment 1/],
    ['dev.ruu.', /empty segment 3/],
    ['my-app.app', /segment 1 \('my-app'\) contains '-'/],
    ['com.' + 'x'.repeat(253), /Android's limit is 255/],  // 257 characters
  ];
  for (const [pkg, why] of refused) assert.throws(() => parseManifest(JSON.stringify({ package: pkg }), 'x'), why, `${pkg} is refused`);
});

// One flag list is documented for `ruu build android <app.ruu|project.zip>`, and a flag means the
// same thing in both forms: it wins over the manifest the input carries. The zip route passed only
// the flags its manifest could not supply, so `--name=Flagged --version-code=9` on a zip built an
// app named and numbered whatever the zip's ruu.json said, and said nothing about it. That is the
// same silent drop `noExtra` exists to refuse, one layer down.
test('a documented flag wins over the zip project\'s manifest, and no flag leaves it alone', async () => {
  const { keygen } = await import('../compiler/backend/apk/build_android.js');
  const { manifestOf } = await import('./helpers/axml-read.mjs');
  const FAKE_SO = Buffer.from('a stand-in for the arm64 library the llvm backend emits\n');
  const ksPath = join(dir, 'zip-flags.json');
  keygen({ out: ksPath, alias: 'debug', cn: 'Ruu Test' });
  const iconPath = join(dir, 'flag-icon.png');
  writeFileSync(iconPath, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
  const zipPath = join(dir, 'flagged.zip');
  writeFileSync(zipPath, makeZip([
    ['ruu.json', JSON.stringify({ name: 'ZipName', package: 'dev.ruu.zipapp', versionCode: 1, versionName: '1.0', entry: 'main.ruu', sign: 'debug' })],
    ['main.ruu', 'fn main() { print("hi"); }\n'],
  ]));
  const shared = {
    compileFileToIr: () => ({ optimized: { env: { fns: new Map([['main', {}]]) } } }),
    getBackend: () => ({ available: () => ({ ok: true }), emit: () => ({ files: [{ path: 'libprogram.so', contents: FAKE_SO }] }) }),
    projectFor: async () => ({}),
    capabilityErrors: async () => [],
    loadFile: () => ({ modules: new Map([['main', { file: 'main.ruu' }]]) }),
    log: () => {},
  };
  // AXML stores a boolean as type 0x12 with data -1/0 and an int as its number, with raw null; the
  // manifest is read back from the artifact so this asserts what shipped, not what was asked for.
  const val = (a) => (a.raw !== null && a.raw !== undefined ? a.raw : (a.type === 0x12 ? (a.data ? 'true' : 'false') : String(a.data)));

  const flagged = await buildProjectZip({
    zipPath, outDir: join(dir, 'zip-flags-out'), keystorePath: ksPath, ...shared,
    pkg: 'dev.ruu.flagged', label: 'Flagged', iconPath,
    permissions: ['android.permission.CAMERA'],
    versionCode: 9, versionName: '9.9',
    fullscreen: false, allowBackup: false, largeHeap: true, windowSoftInputMode: 'adjustResize',
  });
  assert.ok(flagged.outPath.endsWith('dev.ruu.flagged-debug.apk'), `--package names the artifact: ${flagged.outPath}`);
  const tree = manifestOf(flagged.outPath, readFileSync);
  const manifest = tree.find((e) => e.name === 'manifest').attrs;
  const application = tree.find((e) => e.name === 'application').attrs;
  assert.equal(val(manifest.package), 'dev.ruu.flagged');
  assert.equal(val(manifest.versionCode), '9');
  assert.equal(val(manifest.versionName), '9.9');
  assert.equal(val(application.label), 'Flagged');
  assert.equal(val(application.allowBackup), 'false');
  assert.equal(val(application.largeHeap), 'true');
  assert.equal(val(application.windowSoftInputMode), String(0x10));  // adjustResize
  // fullscreen false is the non-fullscreen theme, the one a --no-fullscreen build asks for.
  assert.equal(application.theme.data, 0x01030129);
  const perms = tree.filter((e) => e.name === 'uses-permission').map((e) => val(e.attrs.name));
  assert.ok(perms.includes('android.permission.CAMERA'), `--permission reaches the manifest: ${perms.join(', ')}`);
  assert.ok(readZip(readFileSync(flagged.outPath)).has('res/mipmap-xxxhdpi/ic_launcher.png'), '--icon reaches the package');

  // The other direction: with no flags the zip's own manifest decides, as it always did.
  const plain = await buildProjectZip({ zipPath, outDir: join(dir, 'zip-plain-out'), keystorePath: ksPath, ...shared });
  const plainManifest = manifestOf(plain.outPath, readFileSync).find((e) => e.name === 'manifest').attrs;
  assert.equal(val(plainManifest.package), 'dev.ruu.zipapp');
  assert.equal(val(plainManifest.versionCode), '1');
});
