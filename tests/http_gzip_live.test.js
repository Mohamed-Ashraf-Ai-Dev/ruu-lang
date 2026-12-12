// The two halves of gzip over the real transport, against a server this test runs: the request the
// http module builds asks for gzip, and the body that comes back is decoded rather than handed to
// the caller as compressed bytes.
//
// The server records what the client sent, so the header assertion is about the wire and not about
// the source. And the program is built for wasm as well: http:: calls net::_fetch_raw, which wasm
// refuses by name, so there is no wasm request that could advertise an encoding it cannot decode -
// that refusal is the reason the request side needs no runtime capability check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-httpgz-live-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, ...(ZIG ? { RUU_ZIG: ZIG } : {}) };

const BODY = 'the body that travelled compressed, and came out readable';

// spawnSync would block this process's event loop, and the server the program fetches lives in it,
// so every child is spawned and awaited instead.
const run = (cmd, args) => new Promise((resolve) => {
  const p = spawn(cmd, args, { env });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  const kill = setTimeout(() => p.kill('SIGKILL'), 300000);
  p.on('close', (status) => { clearTimeout(kill); resolve({ status, stdout: out, stderr: err }); });
});

// alwaysGzip models a server that compresses whether or not it was asked.
const seen = [];
const server = createServer((req, res) => {
  seen.push({ path: req.url, accept: req.headers['accept-encoding'] ?? null });
  const asked = /gzip/.test(req.headers['accept-encoding'] ?? '');
  const compress = asked || req.url === '/unasked';
  const bytes = compress ? gzipSync(Buffer.from(BODY, 'utf8')) : Buffer.from(BODY, 'utf8');
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', ...(compress ? { 'content-encoding': 'gzip' } : {}) });
  res.end(bytes);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

const program = (path) => {
  const f = join(dir, `fetch-${path.slice(1)}.ruu`);
  writeFileSync(f, `import http;
fn main() {
  match http::get("${base}${path}") {
    Ok(r) => {
      match http::body_text(r) {
        Ok(t) => { print("ok " + t) }
        Err(e) => { print("err " + e.code) }
      }
    }
    Err(e) => { print("fetch " + e.code) }
  }
}
`);
  return f;
};

for (const path of ['/asked', '/unasked']) {
  const f = program(path);
  const expected = `ok ${BODY}\n`;
  test(`the interpreter decodes a gzip body from ${path}`, async () => {
    const r = await run(process.execPath, [ruu, 'run', '--net-allow=127.0.0.1', f]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected);
  });
  // One built backend per path: js reads the reply the same way on both, and a build is the slow
  // half of this file, so the pair of paths is covered across the two of them.
  const backend = path === '/asked' ? 'llvm' : 'js';
  test(`${backend} answers the same for ${path}`, { skip: backend === 'llvm' && !ZIG ? 'zig is not available' : false }, async () => {
    const out = join(dir, `${backend}${path.replace('/', '-')}`);
    const b = await run(process.execPath, [ruu, 'build', `--backend=${backend}`, '--net-allow=127.0.0.1', `--out=${out}`, f]);
    assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-900));
    const r = backend === 'llvm'
      ? await run(join(out, 'program'), [])
      : await run(process.execPath, [join(out, 'program.mjs')]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected);
  });
}

test('every request the http module sent asked for gzip, and every one was answered with one', () => {
  assert.ok(seen.length >= 4, `saw ${seen.length} requests`);
  for (const s of seen) assert.match(s.accept ?? '', /gzip/, `${s.path} was fetched without Accept-Encoding: gzip`);
});

test('the string api does not ask for an encoding it cannot read', async () => {
  const f = join(dir, 'string-api.ruu');
  // net:: is a native namespace, not a module: there is nothing to import.
  writeFileSync(f, `fn main() {
  match net::http_get("${base}/string-api") {
    Ok(t) => { print("ok " + t) }
    Err(e) => { print("err " + e.code) }
  }
}
`);
  const r = await run(process.execPath, [ruu, 'run', '--net-allow=127.0.0.1', f]);
  assert.equal(r.status, 0, r.stderr);
  const last = seen[seen.length - 1];
  assert.equal(last.path, '/string-api');
  assert.equal(last.accept, null, 'net::http_get must not advertise gzip: it returns text and cannot decode');
});

test('wasm refuses the fetch by name, so no wasm request advertises an encoding it cannot decode', async () => {
  const b = await run(process.execPath, [ruu, 'build', '--backend=wasm', `--out=${join(dir, 'wasm')}`, program('/asked')]);
  assert.notEqual(b.status, 0, 'an http program must not build for wasm');
  assert.match(b.stderr, /'net::_fetch_raw' is not in this build target/);
});
