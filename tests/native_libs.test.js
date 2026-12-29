// C libraries a project declares in its own ruu.json: the build compiles them for the target, links
// the archive, and the program calls them through an ordinary extern "C". The positive case is one
// test; the other four are the refusals, because a feature that fetches code and links it is only as
// good as what it does when the fetch, the digest or the declaration is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const skip = ZIG ? false : 'needs RUU_ZIG and the llvm backend';
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-native-'));
const cache = join(dir, 'cache');
test.after(() => rmSync(dir, { recursive: true, force: true }));

// One small C library, written here rather than downloaded: the point of this file is the mechanism,
// and a test that needs the network to run is a test that fails on a train.
const LIB_C = `int triple(int x) { return x * 3; }\nconst char* greeting(void) { return "hello from C"; }\n`;

function project(name, native, files = { 'triple.c': LIB_C }) {
  const p = join(dir, name);
  mkdirSync(p, { recursive: true });
  for (const [f, body] of Object.entries(files)) writeFileSync(join(p, f), body);
  writeFileSync(join(p, 'ruu.json'), JSON.stringify({ name: name.replace(/[^A-Za-z0-9_]/g, '_'), version: '1.0.0', entry: 'main.ruu', native, dependencies: {} }, null, 2));
  writeFileSync(join(p, 'main.ruu'), [
    'extern "C" fn triple(x: int64) -> int64;',
    'extern "C" fn greeting() -> borrowed string;',
    'fn main() {',
    '  unsafe {',
    '    print(to_string(triple(14)));',
    '    print(greeting());',
    '  }',
    '}',
    '',
  ].join('\n'));
  return p;
}

function build(p, out) {
  return spawnSync(process.execPath, [cli, 'build', 'main.ruu', '--backend=llvm', `--out=${out}`], {
    cwd: p, encoding: 'utf8', timeout: 180000,
    env: { ...process.env, RUU_ZIG: ZIG, RUU_CACHE_DIR: cache },
  });
}

test('a declared C library is compiled for the target, linked, and called through extern "C"', { skip }, () => {
  const p = project('vendored', { triple: { sources: ['triple.c'], files: { 'triple.c': 'triple.c' } } });
  const out = join(dir, 'v-out');
  const b = build(p, out);
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  assert.match(b.stdout, /linked C libraries .*libtriple-host\.a/, b.stdout);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '42\nhello from C\n', 'the program must call the C function and read its string result');
});

test('a URL without a sha256 is refused: an unpinned fetch is not a dependency', { skip }, () => {
  const p = project('unpinned', { triple: { sources: ['triple.c'], files: { 'triple.c': { url: 'https://example.invalid/triple.c' } } } });
  const b = build(p, join(dir, 'u-out'));
  assert.notEqual(b.status, 0);
  assert.match(`${b.stdout}${b.stderr}`, /sha256/);
  assert.match(`${b.stdout}${b.stderr}`, /E-PKG-0005/);
});

test('an unknown field in a declaration is refused, not ignored', { skip }, () => {
  const p = project('typo', { triple: { sorces: ['triple.c'], sources: ['triple.c'], files: { 'triple.c': 'triple.c' } } });
  const b = build(p, join(dir, 't-out'));
  assert.notEqual(b.status, 0);
  assert.match(`${b.stdout}${b.stderr}`, /unknown field\(s\) sorces/);
});

test('a sha256 mismatch refuses, prints both hashes, and leaves nothing in the cache', { skip }, async () => {
  const body = 'int triple(int x) { return x * 3; }\n';
  // The server runs in its OWN process: the build below is spawnSync, which blocks this process's
  // event loop, and a server living here would never answer the child's request.
  const script = `const http=require('node:http');const b=${JSON.stringify(body)};const s=http.createServer((q,r)=>{r.writeHead(200);r.end(b)});s.listen(0,'127.0.0.1',()=>console.log(s.address().port));`;
  const server = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    server.stdout.on('data', (d) => { buf += d; const m = buf.match(/(\d+)/); if (m) resolve(Number(m[1])); });
    server.on('exit', () => reject(new Error('the test server exited before it listened')));
  });
  try {
    const wrong = 'f'.repeat(64);
    const p = project('mismatch', { triple: { sources: ['mm.c'], files: { 'mm.c': { url: `http://127.0.0.1:${port}/mm.c`, sha256: wrong } } } }, { 'mm.c': body });
    const b = build(p, join(dir, 'm-out'));
    assert.notEqual(b.status, 0);
    const text = `${b.stdout}${b.stderr}`;
    assert.match(text, /does not match the sha256/);
    assert.match(text, new RegExp(`expected ${wrong}`), 'the refusal prints the hash the manifest pinned');
    assert.match(text, new RegExp(createHash('sha256').update(body).digest('hex')), 'the refusal prints the hash it got');
    // The cache must not hold the wrong bytes: a later build would otherwise be satisfied by them.
    const nativeDir = join(cache, 'native');
    const held = existsSync(nativeDir) ? readdirSync(nativeDir, { recursive: true }).filter((f) => String(f).endsWith('mm.c')) : [];
    assert.deepEqual(held, [], `the cache holds a file from a refused fetch: ${held.join(', ')}`);
  } finally { server.kill(); }
});

test('an offline build of an uncached URL refuses by name instead of failing at link time', { skip }, () => {
  // No server on this port: the fetch fails the way an offline machine's does.
  const p = project('offline', { triple: { sources: ['triple.c'], files: { 'triple.c': { url: 'http://127.0.0.1:1/triple.c', sha256: 'a'.repeat(64) } } } });
  const b = build(p, join(dir, 'o-out'));
  assert.notEqual(b.status, 0);
  const text = `${b.stdout}${b.stderr}`;
  assert.match(text, /is not cached for this project and target/);
  assert.match(text, /does not fall back to another cache entry/);
});
