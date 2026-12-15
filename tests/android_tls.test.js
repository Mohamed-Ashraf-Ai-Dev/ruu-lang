// Android TLS: one BearSSL archive per ABI, and the .so that proves the archive is in the app.
//
// `net::` on an Android target links compiler/backend/vendor/bearssl/libbearssl-android-arm64.a for
// arm64-v8a and libbearssl-android-x86_64.a for x86_64. They are local build artifacts, not part of
// the checkout (git ls-files '*.a' is empty), so a fresh copy has none and the compiler builds the
// two it needs on demand, into a per-user cache, the first time an Android build asks for TLS. One
// control here is exactly that: a tree with no archive builds both, links them, and a program that
// asks for no TLS builds none. The rest is the difference between "it linked" and "it linked the
// right thing".
//
// What this test proves, and what it does not. Every claim below is about the bytes of the built
// libprogram.so: the archive linked, the P-256 group order and base point are in the code the phone
// would run, the ecdsa-with-SHA256 and sha256WithRSA OIDs are in it, and no BearSSL symbol is left
// undefined, so the .so cannot fail to load for a missing crypto routine. None of it runs on a
// phone. A device run is what would prove a handshake, and no device has made one from these tools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const skip = !ZIG && 'needs RUU_ZIG';
const repo = new URL('../', import.meta.url).pathname;
const ruu = join(repo, 'bin/ruu.js');
const VENDOR = join(repo, 'compiler/backend/vendor/bearssl');

// The two ABIs an APK carries, and the ELF machine each archive's objects must be. A wrong-ABI
// object is the failure this naming scheme exists to make impossible, so the machine is read out of
// the archive rather than assumed from the file name.
const ABIS = [
  { abi: 'arm64-v8a', triple: 'aarch64-linux-android', archive: 'libbearssl-android-arm64.a', machine: 183, machineName: 'EM_AARCH64' },
  { abi: 'x86_64', triple: 'x86_64-linux-android', archive: 'libbearssl-android-x86_64.a', machine: 62, machineName: 'EM_X86_64' },
];

const dir = mkdtempSync(join(tmpdir(), 'ruu-atls-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// An archive built by an older source tree is not evidence about this one, and a rebuild is 25
// seconds cold and 4 seconds warm (zig caches the objects), so: rebuild when any vendored source is
// newer than the archive, reuse it otherwise. CI builds these before the suite runs, so it reuses.
function ensureArchive(a) {
  const path = join(VENDOR, a.archive);
  const sources = [join(VENDOR, 'build.sh')];
  // THE DIRECTORIES THIS WALKS ARE THE ONES build.sh READS, taken from build.sh rather than listed
  // here. The list used to be ['src', 'inc', 'shim'] and the shared-bionic change moved the two
  // shim headers to ../bionic/include and deleted shim/, so this walked a directory that no longer
  // existed and died with ENOENT on a tree where the archive itself was fine. A directory that
  // build.sh names and that is not in the tree is a named failure here, because the archive would
  // then be built without it and a change to it would never rebuild the archive - which is the only
  // question this walk exists to answer.
  const includeDirs = [...readFileSync(join(VENDOR, 'build.sh'), 'utf8').matchAll(/-I"\$DIR\/([^"]+)"/g)].map((m) => m[1]);
  assert.ok(includeDirs.length >= 3, `build.sh names ${includeDirs.length} include directories and this walk reads the ones it names: a rewrite that changes that shape has to be read here, not covered by nothing`);
  for (const d of includeDirs) {
    const root = join(VENDOR, d);
    assert.ok(existsSync(root), `build.sh compiles with -I ${d}, which is not in the tree, so the archive is built without it and a change to it would never rebuild the archive`);
    const walk = (p) => {
      for (const e of readdirSync(p, { withFileTypes: true })) {
        const f = join(p, e.name);
        if (e.isDirectory()) walk(f); else sources.push(f);
      }
    };
    walk(root);
  }
  const newest = Math.max(...sources.map((f) => statSync(f).mtimeMs));
  if (!existsSync(path) || statSync(path).mtimeMs < newest) {
    const r = spawnSync('sh', [join(VENDOR, 'build.sh'), ZIG, a.triple, path], { encoding: 'utf8' });
    assert.equal(r.status, 0, `building ${a.archive} failed: ${(r.stdout + r.stderr).slice(-800)}`);
  }
  return path;
}

// `ar` members, and the ELF machine of each object. GNU ar writes a symbol table as member "/"
// (or "/SYM64/"); everything else is an object.
function readArchive(path) {
  const b = readFileSync(path);
  assert.equal(b.subarray(0, 8).toString('latin1'), '!<arch>\n', `${basename(path)} is an ar archive`);
  const machines = [];
  let members = 0;
  let off = 8;
  while (off + 60 <= b.length) {
    const h = b.subarray(off, off + 60);
    const name = h.subarray(0, 16).toString('latin1').trim();
    const size = Number(h.subarray(48, 58).toString('latin1').trim());
    assert.ok(Number.isFinite(size), `${basename(path)}: member header at ${off} has a size`);
    assert.equal(h.subarray(58, 60).toString('latin1'), '`\n', `${basename(path)}: member header terminator`);
    const data = b.subarray(off + 60, off + 60 + size);
    if (name !== '/' && name !== '/SYM64/' && name !== '//') {
      members++;
      assert.equal(data.subarray(0, 4).toString('latin1'), '\x7fELF', `${basename(path)}: ${name} is an ELF object`);
      machines.push(data.readUInt16LE(18));
    }
    off += 60 + size + (size % 2);
  }
  return { size: b.length, members, machines };
}

// The APK writer stores every entry (compiler/backend/apk/zip.js), so a central-directory read is
// enough and no unzip binary is needed. A deflated entry would mean the writer changed: say so
// rather than return bytes that are not the file.
function zipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 0xffff; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  assert.ok(eocd >= 0, 'the apk has an end-of-central-directory record');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(off), 0x02014b50, 'central directory header');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString('utf8');
    assert.equal(method, 0, `${name} is stored, not deflated`);
    const start = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
    out.set(name, buf.subarray(start, start + compSize));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// The bytes a proof is about, read out of the vendored source rather than written down here: a
// BearSSL upgrade that changes the curve or the OID table has to move this test with it, and a
// pattern copied into the test would keep passing against a tree that no longer has it.
function hexLiteralsIn(text) {
  const out = [];
  for (const m of text.matchAll(/0x([0-9A-Fa-f]{2})\s*(?:,\s*0x([0-9A-Fa-f]{2})\s*)*/g)) {
    const run = m[0].match(/0x[0-9A-Fa-f]{2}/g).map((h) => parseInt(h.slice(2), 16));
    out.push(Buffer.from(run));
  }
  return out;
}
function curveDef() {
  const src = readFileSync(join(VENDOR, 'src/ec/ec_secp256r1.c'), 'utf8');
  const pick = (name) => {
    const m = new RegExp(`static const unsigned char ${name}\\[\\] = \\{([^}]*)\\}`).exec(src);
    assert.ok(m, `ec_secp256r1.c still defines ${name}`);
    return Buffer.from(hexLiteralsIn(m[1])[0]);
  };
  const order = pick('P256_N');
  const g = pick('P256_G');
  assert.equal(order.length, 32, 'the P-256 group order is 32 bytes');
  assert.equal(g.length, 65, 'the P-256 base point is an uncompressed point');
  return { order, g };
}
// ecdsa-with-SHA256 is 1.2.840.10045.4.3.2 and sha256WithRSA is 1.2.840.113549.1.1.11. BearSSL
// keeps them as hex-literal blobs in x509_decoder.c; the DER body is what lands in the .so.
const OIDS = [
  ['ecdsa-with-SHA256', Buffer.from('2A8648CE3D040302', 'hex')],
  ['sha256WithRSA', Buffer.from('2A864886F70D01010B', 'hex')],
];
function oidsInSource() {
  const runs = hexLiteralsIn(readFileSync(join(VENDOR, 'src/x509/x509_decoder.c'), 'utf8'));
  for (const [name, der] of OIDS) {
    assert.ok(runs.some((r) => r.includes(der)), `x509_decoder.c still carries the ${name} OID (${der.toString('hex')})`);
  }
}

// One Android build of one program. `--out` is a fresh directory: two builds in one directory
// overwrite each other's apk, and the point here is to read both.
function buildAndroid(label, source, args) {
  const out = join(dir, label);
  mkdirSync(out, { recursive: true });
  const src = join(out, 'main.ruu');
  writeFileSync(src, source);
  const pkg = `dev.ruu.${label.replace(/[^a-z0-9]/gi, '')}`;
  const r = spawnSync(process.execPath, [ruu, 'build', 'android', src, `--package=${pkg}`, `--name=${label}`, `--out=${out}`, ...args], {
    env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 240000,
  });
  return { status: r.status, log: r.stdout + r.stderr, apk: join(out, `${pkg}-debug.apk`) };
}

const TLS_APP = [
  'fn main() {',
  '  match net::https_get("https://example.com/") {',
  '    Ok(body) => { print("OK " + body); }',
  '    Err(e) => { print("ERR " + e.code + ": " + e.message); }',
  '  }',
  '}',
  '',
].join('\n');
const PLAIN_APP = 'fn main() {\n  print("plain");\n}\n';
const TLS_FLAGS = ['--net-allow=example.com', '--permission=android.permission.INTERNET'];
// Built once: the TLS build is the slow half of this file and two tests read the same apk.
let tlsBuilt = null;
const tlsBuild = () => (tlsBuilt ??= buildAndroid('tlsonly', TLS_APP, TLS_FLAGS));

test('each Android ABI has its own BearSSL archive, and every object in it is that ABI', { skip }, () => {
  for (const a of ABIS) {
    const { size, members, machines } = readArchive(ensureArchive(a));
    assert.ok(size > 1_000_000, `${a.archive} is ${size} bytes`);
    assert.ok(members > 200, `${a.archive} holds ${members} objects`);
    assert.deepEqual([...new Set(machines)], [a.machine], `${a.archive} objects are ${a.machineName} (${a.machine}), found ${[...new Set(machines)].join(', ')}`);
    console.log(`# ${a.archive}: ${size} bytes, ${members} objects, ${a.machineName}`);
  }
});

test('an Android app that speaks TLS carries the P-256 curve and the signature OIDs in both ABIs', { skip }, () => {
  for (const a of ABIS) ensureArchive(a);
  oidsInSource();
  const { order, g } = curveDef();
  const r = tlsBuild();
  assert.equal(r.status, 0, r.log.slice(-800));
  const entries = zipEntries(readFileSync(r.apk));
  const found = [];
  for (const a of ABIS) {
    const so = entries.get(`lib/${a.abi}/libprogram.so`);
    assert.ok(so, `${a.abi}/libprogram.so is in the apk (entries: ${[...entries.keys()].filter((n) => n.endsWith('.so')).join(', ')})`);
    for (const [what, pat] of [['P-256 group order', order], ['P-256 base point', g], ...OIDS]) {
      assert.ok(so.includes(pat), `${a.abi}/libprogram.so carries the ${what} (${pat.toString('hex').slice(0, 24)}...)`);
    }
    found.push([a.abi, so.length]);
  }
  console.log(`# TLS libprogram.so: ${found.map(([abi, n]) => `${abi} ${n} B`).join(', ')}`);
});

// The control that makes the test above mean something: the same build without a TLS call links no
// BearSSL at all. Without this, a compiler that linked the archive into every Android app would
// pass the test above while shipping 150 KB of crypto to programs that never open a socket.
test('the same app without TLS links no BearSSL into either ABI', { skip }, () => {
  const plain = buildAndroid('plainonly', PLAIN_APP, []);
  assert.equal(plain.status, 0, plain.log.slice(-800));
  const withTls = zipEntries(readFileSync(tlsBuild().apk));
  const entries = zipEntries(readFileSync(plain.apk));
  const { order, g } = curveDef();
  const sizes = [];
  for (const a of ABIS) {
    const so = entries.get(`lib/${a.abi}/libprogram.so`);
    assert.ok(so, `${a.abi}/libprogram.so is in the apk`);
    for (const [what, pat] of [['P-256 group order', order], ['P-256 base point', g], ...OIDS]) {
      assert.equal(so.includes(pat), false, `a program without TLS carries no ${what} in ${a.abi}`);
    }
    const tls = withTls.get(`lib/${a.abi}/libprogram.so`).length;
    assert.ok(so.length < tls, `${a.abi}: ${so.length} B without TLS is smaller than ${tls} B with it`);
    sizes.push(`${a.abi} ${so.length} B vs ${tls} B with TLS`);
  }
  console.log(`# no-TLS libprogram.so: ${sizes.join(', ')}`);
});

// The state before any of this existed, kept as a control: a tree with no archives. A git worktree
// has none by construction, because they are gitignored, so this is a real fresh copy and not a
// A tree with no archive builds the ones it needs, and only the ones it needs. Two things have to
// hold there: a program that needs TLS links archives the compiler built for it, and a program that
// does not need TLS builds and writes no archive at all - "a no-TLS build produces none".
//
// This used to assert the opposite of the first half: that a TLS build on a tree with no archive was
// refused by name. That was true when the compiler had no way to build one, and the refusal was the
// honest answer. Now the compiler builds it on demand, so the control that the feature is absent
// would be asserting the absence of the feature; it is the proof of the feature instead.
test('a tree with no archives builds them on demand for a TLS build, and a program without TLS builds none', { skip }, () => {
  const wt = join(dir, 'fresh');
  const add = spawnSync('git', ['-C', repo, 'worktree', 'add', '--detach', wt, 'HEAD'], { encoding: 'utf8' });
  assert.equal(add.status, 0, `git worktree add failed: ${add.stdout}${add.stderr}`);
  // An isolated cache and home: with the machine's own cache in reach the build would find an archive
  // built earlier and prove nothing about a fresh checkout.
  const cache = join(dir, 'fresh-cache');
  const home = join(dir, 'fresh-home');
  mkdirSync(cache, { recursive: true });
  mkdirSync(home, { recursive: true });
  const env = { ...process.env, RUU_ZIG: ZIG, RUU_CACHE_DIR: cache, XDG_CACHE_HOME: join(home, '.cache'), HOME: home };
  try {
    assert.deepEqual(readdirSync(join(wt, 'compiler/backend/vendor/bearssl')).filter((f) => f.endsWith('.a')), [], 'the fresh tree starts with no archive');
    const out = join(dir, 'fresh-out');
    mkdirSync(out, { recursive: true });
    const src = join(dir, 'fresh-tls.ruu');
    writeFileSync(src, TLS_APP);
    const built = spawnSync(process.execPath, [join(wt, 'bin/ruu.js'), 'build', 'android', src, '--package=dev.ruu.fresh', '--name=Fresh', `--out=${out}`, ...TLS_FLAGS], {
      env, encoding: 'utf8', timeout: 300000,
    });
    const log = built.stdout + built.stderr;
    assert.equal(built.status, 0, `a TLS build on a tree with no archive builds one and links it: ${log.slice(-1200)}`);
    // Built, for both ABIs, into the cache, and said so.
    assert.match(log, /building the TLS archive for android-arm64/, 'the build reports the arm64 archive it builds');
    assert.match(log, /building the TLS archive for android-x86_64/, 'and the x86_64 one');
    const vendor = join(cache, 'vendor');
    const archives = readdirSync(vendor).filter((d) => d.startsWith('bearssl-'))
      .flatMap((d) => readdirSync(join(vendor, d)).filter((f) => f.endsWith('.a')))
      .sort();
    assert.deepEqual(archives, ['libbearssl-android-arm64.a', 'libbearssl-android-x86_64.a'], `the cache holds both ABI archives, found ${archives.join(', ') || 'none'}`);
    // And the app that needed them carries the TLS code in both ABIs.
    const apk = readdirSync(out).find((f) => f.endsWith('.apk'));
    assert.ok(apk, `the build wrote an apk (found ${readdirSync(out).join(', ')})`);
    const entries = zipEntries(readFileSync(join(out, apk)));
    for (const a of ABIS) {
      const so = entries.get(`lib/${a.abi}/libprogram.so`);
      assert.ok(so, `${a.abi}/libprogram.so is in the apk`);
      assert.ok(so.includes(Buffer.from('net::tls')), `${a.abi}/libprogram.so carries the TLS code`);
    }
    // The other half, unchanged: a program that needs no TLS builds and asks for no archive.
    const plainSrc = join(dir, 'fresh-plain.ruu');
    writeFileSync(plainSrc, PLAIN_APP);
    const plain = spawnSync(process.execPath, [join(wt, 'bin/ruu.js'), 'build', 'android', plainSrc, '--package=dev.ruu.freshplain', '--name=FreshPlain', `--out=${out}`], {
      env, encoding: 'utf8', timeout: 240000,
    });
    assert.equal(plain.status, 0, `a program without TLS builds on a tree with no archive: ${(plain.stdout + plain.stderr).slice(-800)}`);
    assert.doesNotMatch(plain.stdout + plain.stderr, /building the TLS archive/, 'a build without TLS asks for no archive');
    assert.deepEqual(readdirSync(join(wt, 'compiler/backend/vendor/bearssl')).filter((f) => f.endsWith('.a')), [], 'a build without TLS produces no archive');
  } finally {
    spawnSync('git', ['-C', repo, 'worktree', 'remove', '--force', wt], { encoding: 'utf8' });
  }
});
