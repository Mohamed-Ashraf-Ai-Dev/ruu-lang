// net::https_get over real TLS on the native backend: a successful handshake and a body, plus
// the three refusals that make the handshake worth something (an untrusted issuer, a
// certificate issued for another name, and a server that is not speaking TLS at all).
//
// The certificates under tests/tls/ are test fixtures, valid to 2126: ca.pem signs
// server.pem (DNS:localhost) and wrongname.pem (DNS:wrong.example). The runtime loads trust
// anchors from the directory named by RUU_TLS_CA_DIR, and it reads PEM only - a DER file in
// that directory is skipped, which is how an empty CA directory behaves.
//
// Known gap this test does not cover: a URL whose host is an IP literal only matches a
// certificate that carries the address as a dNSName; a proper iPAddress SAN is not honoured
// (found by hand against BearSSL's minimal validator).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createTlsServer } from 'node:tls';
import { createServer as createHttpServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const fixtures = new URL('./tls/', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-tls-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const caDir = join(dir, 'ca');
mkdirSync(caDir);
copyFileSync(join(fixtures, 'ca.pem'), join(caDir, 'ca.pem'));
const emptyCaDir = join(dir, 'no-ca');
mkdirSync(emptyCaDir);

const skip = !ZIG && 'needs RUU_ZIG';
// Two sentences, identical on the interpreter, the js backend and native llvm. The engine's own
// number used to be in the native message ("TLS error 3"), which no program can act on and the
// other backends cannot produce, so it is gone and the distinction it carried is kept: a rejected
// certificate and a failed handshake are different failures and now say so in the same words.
const rejected = (host, port) => `ERR net::tls: the certificate for ${host}:${port} was rejected`;
const handshake = (host, port) => `ERR net::tls: the TLS handshake with ${host}:${port} failed`;

// A TLS server that answers one request with a fixed body, on an ephemeral port.
function startTls(certName) {
  return new Promise((resolve) => {
    const server = createTlsServer({
      key: readFileSync(join(fixtures, `${certName}.key`)),
      cert: readFileSync(join(fixtures, `${certName}.pem`)),
    }, (sock) => {
      sock.on('error', () => {});
      sock.on('data', () => sock.end('HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello'));
    });
    server.on('tlsClientError', () => {});
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// Build one program for this port, so the port is in the source rather than an argument.
function build(port, host = 'localhost') {
  const src = join(dir, `https_${port}_${host.replace(/\./g, '-')}.ruu`);
  writeFileSync(src, [
    'fn main() {',
    `  match net::https_get_ms("https://${host}:${port}/hello", 2000) {`,
    '    Ok(body) => { print("OK " + body); }',
    '    Err(e) => { print("ERR " + e.code + ": " + e.message); }',
    '  }',
    '}',
    '',
  ].join('\n'));
  const out = join(dir, `https_${port}_${host.replace(/\./g, '-')}`);
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', '--net-allow=localhost,127.0.0.1', `--out=${out}`], {
    env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 180000,
  });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  return join(out, 'program');
}

// The TLS server runs in this process, so the program under test must be spawned
// asynchronously: spawnSync would block this process's event loop and the server could
// never complete the handshake (the child would report a TLS failure instead).
function run(program, caEnv) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, [], { env: { ...process.env, RUU_TLS_CA_DIR: caEnv } });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('program timed out')); }, 60000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout: out, stderr: err }); });
  });
}

async function runOk(program, caEnv) {
  const r = await run(program, caEnv);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test('https: a TLS server with a trusted certificate returns the body', { skip }, async () => {
  const server = await startTls('server');
  try {
    const program = build(server.address().port);
    assert.equal(await runOk(program, caDir), 'OK hello');
  } finally {
    server.close();
  }
});

test('https: the same server is refused when the issuer is not trusted', { skip }, async () => {
  const server = await startTls('server');
  try {
    const program = build(server.address().port);
    assert.equal(await runOk(program, emptyCaDir), rejected('localhost', server.address().port));
  } finally {
    server.close();
  }
});

test('https: a certificate issued for another name is refused', { skip }, async () => {
  const server = await startTls('wrongname');
  try {
    const program = build(server.address().port);
    assert.equal(await runOk(program, caDir), rejected('localhost', server.address().port));
  } finally {
    server.close();
  }
});

test('https: a plain HTTP server on the port fails the handshake', { skip }, async () => {
  const server = createHttpServer((req, res) => res.end('hello'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const program = build(server.address().port);
    assert.equal(await runOk(program, caDir), handshake('localhost', server.address().port));
  } finally {
    server.close();
  }
});

// A certificate that carries the address the modern way: as an iPAddress SAN. BearSSL's
// minimal validator matches dNSName entries only, so the client does this check itself for a
// url whose host is an IPv4 literal (llvm.js: net_host_is_ipv4 + cert_ip_san_match).
test('https: a certificate with an iPAddress SAN is accepted for the address', { skip }, async () => {
  const server = await startTls('ip');
  try {
    const program = build(server.address().port, '127.0.0.1');
    assert.equal(await runOk(program, caDir), 'OK hello');
  } finally {
    server.close();
  }
});

test('https: a dNSName certificate is refused for an address', { skip }, async () => {
  const server = await startTls('server');
  try {
    const program = build(server.address().port, '127.0.0.1');
    assert.equal(await runOk(program, caDir), rejected('127.0.0.1', server.address().port));
  } finally {
    server.close();
  }
});

// The interpreter and the js backend now speak https too, through Node's TLS client with
// verification on: Node's bundled roots plus the PEM files in RUU_TLS_CA_DIR, which is the same
// variable the native backend reads, so the same fixtures decide all three. The three refusals
// above are the point of the feature, so two of them are repeated here rather than assumed.
function srcFor(port, host = 'localhost') {
  const src = join(dir, `node_https_${port}_${host.replace(/\./g, '-')}.ruu`);
  writeFileSync(src, [
    'fn main() {',
    `  match net::https_get("https://${host}:${port}/hello") {`,
    '    Ok(body) => { print("OK " + body); }',
    '    Err(e) => { print("ERR " + e.code + ": " + e.message); }',
    '  }',
    '}',
    '',
  ].join('\n'));
  return src;
}
function runNode(args, caEnv) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env: { ...process.env, RUU_TLS_CA_DIR: caEnv } });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('program timed out')); }, 60000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout: out, stderr: err }); });
  });
}
const interpreterRun = (src, caEnv) => runNode([ruu, 'run', '--net-allow=localhost,127.0.0.1', src], caEnv);

test('interpreter: a trusted certificate returns the body, and an untrusted one is net::tls', async () => {
  const server = await startTls('server');
  try {
    const src = srcFor(server.address().port);
    const a = await interpreterRun(src, caDir);
    assert.equal(a.status, 0, a.stderr);
    assert.equal(a.stdout.trim(), 'OK hello');
    const b = await interpreterRun(src, emptyCaDir);
    assert.equal(b.status, 0, b.stderr);
    assert.equal(b.stdout.trim(), rejected('localhost', server.address().port));
  } finally {
    server.close();
  }
});

test('interpreter: a certificate issued for another name is refused', async () => {
  const server = await startTls('wrongname');
  try {
    const r = await interpreterRun(srcFor(server.address().port), caDir);
    assert.equal(r.stdout.trim(), rejected('localhost', server.address().port));
  } finally {
    server.close();
  }
});

test('js: a trusted certificate returns the body, and an untrusted one is net::tls', async () => {
  const server = await startTls('server');
  try {
    const src = srcFor(server.address().port);
    const out = join(dir, 'jshttps');
    const b = spawnSync(process.execPath, [ruu, 'build', '--backend=js', '--net-allow=localhost,127.0.0.1', `--out=${out}`, src], { encoding: 'utf8' });
    assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
    const a = await runNode([join(out, 'program.mjs')], caDir);
    assert.equal(a.stdout.trim(), 'OK hello');
    const c = await runNode([join(out, 'program.mjs')], emptyCaDir);
    assert.equal(c.stdout.trim(), rejected('localhost', server.address().port));
  } finally {
    server.close();
  }
});
