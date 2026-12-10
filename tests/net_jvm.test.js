// The network primitive on a real JVM, against a real TLS server and a real WebSocket server.
//
// WHAT RUNS. Bridge.java + Net.java (the wrapper's own classes) compiled with ecj or javac, driven
// through Bridge.direct - the exact entry point compiler/backend/android_bridge.c calls from Ruu's
// thread on a phone - against tests/net/server.mjs: an HTTPS server and an RFC 6455 server written in
// JavaScript on Node's OpenSSL. The client is therefore checked against a second implementation of
// the protocol, not against itself.
//
// WHAT IT PROVES. The reply frame (status, headers, body), a request header, a POST body echoed, a
// 404 as a reply rather than an exception, a 100 KB body, a redirect followed, Arabic and a character
// outside the BMP, a 200 KB request body, an untrusted certificate refused (verification is on, not
// skipped), an unknown host, a bad scheme/method/header, a read timeout, the file channel refused,
// and for the WebSocket: handshake, text and binary echo, the escape table, fragment reassembly,
// 200 KB in both directions, a ping answered silently, a server close code, the handle cap, a refused
// handshake, and cleartext ws://.
//
// WHAT IT DOES NOT PROVE. Android's TLS provider (Conscrypt), its system trust store, ART, and the
// JNI hop from the .so into this Java. Those need a device or an emulator; tests/net_bridge.test.js
// covers the JNI hop on a host JVM with the real android_bridge.c.
//
// Skips, with a reason, when openssl, keytool, java or a Java compiler is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wrapperDir = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0');

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

// A port the OS says is free right now. The window between closing this probe and the server
// binding is small and the test is the only thing on the machine using these ports.
function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

function openssl(args, cwd) {
  const r = spawnSync('openssl', args, { encoding: 'utf8', cwd });
  assert.equal(r.status, 0, `openssl ${args.join(' ')} failed:\n${r.stdout}${r.stderr}`);
}

function selfSigned(dir, name, cn) {
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.crt`,
    '-days', '2', '-subj', `/CN=${cn}`, '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], dir);
}

async function startServer(dir, ports) {
  const child = spawn(process.execPath, [join(root, 'tests/net/server.mjs'), dir, ...ports.map(String)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  const want = ports.length;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const lines = readLog(dir);
    const listening = lines.filter((l) => l.kind === 'listening').length;
    if (listening >= want) return child;
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  child.kill('SIGKILL');
  throw new Error(`the test server did not come up:\n${out}`);
}

function readLog(dir) {
  const p = join(dir, 'server.jsonl');
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8').split('\n').filter((l) => l.trim().length > 0).map((l) => {
    try { return JSON.parse(l); } catch { return { kind: 'unparsable', raw: l }; }
  });
}

test('the network primitive answers HTTPS and WebSocket on a real JVM', { timeout: 300000 }, async (t) => {
  const jc = compiler();
  if (!jc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the network harness');
  if (!has('java')) return t.skip('no java here');
  if (!has('openssl')) return t.skip('no openssl here: the test needs a certificate to serve TLS with');
  if (!has('keytool')) return t.skip('no keytool here: the client needs a trust store to trust the test certificate');

  const dir = mkdtempSync(join(tmpdir(), 'ruu-net-'));
  let server = null;
  try {
    selfSigned(dir, 'server', 'localhost');
    selfSigned(dir, 'untrusted', 'localhost');
    // The client's trust store holds the first certificate and not the second.
    const ks = spawnSync('keytool', ['-importcert', '-noprompt', '-alias', 'ruu', '-file', join(dir, 'server.crt'),
      '-keystore', join(dir, 'trust.p12'), '-storetype', 'PKCS12', '-storepass', 'changeit'], { encoding: 'utf8' });
    assert.equal(ks.status, 0, `keytool failed:\n${ks.stdout}${ks.stderr}`);

    const [httpsPort, wssPort, wsPort, untrustedPort] = [await freePort(), await freePort(), await freePort(), await freePort()];
    server = await startServer(dir, [httpsPort, wssPort, wsPort, untrustedPort]);

    const classes = join(dir, 'classes');
    const srcs = ['Bridge.java', 'Net.java'].map((f) => join(wrapperDir, f));
    srcs.push(join(root, 'tests/net/NetHarness.java'));
    const build = spawnSync(jc.cmd, [
      ...jc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', classes, ...srcs,
    ], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling the wrapper's network classes failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync('java', [
      `-Djavax.net.ssl.trustStore=${join(dir, 'trust.p12')}`,
      '-Djavax.net.ssl.trustStoreType=PKCS12',
      '-Djavax.net.ssl.trustStorePassword=changeit',
      '-cp', classes, 'dev.ruu.app0.NetHarness',
      `https://127.0.0.1:${httpsPort}`,
      `https://127.0.0.1:${untrustedPort}`,
      `wss://127.0.0.1:${wssPort}`,
      `ws://127.0.0.1:${wsPort}`,
      join(dir, 'server.crt'),
    ], { encoding: 'utf8', timeout: 180000 });
    const log = String(run.stdout) + String(run.stderr);

    // A count with its failing count, and no failure allowed: the rule this repository runs on.
    const last = log.trim().split('\n').pop();
    assert.match(last || '', /^pass=\d+ fail=0$/, `the harness must end with pass=N fail=0, got "${last}":\n${log.slice(-4000)}`);
    assert.equal(run.status, 0, `the harness failed:\n${log.slice(-4000)}`);
    const n = Number((/pass=(\d+)/.exec(last) || [])[1]);
    assert.ok(n >= 40, `expected at least 40 checks, got ${n}`);

    // The checks that carry the claim, by name.
    for (const line of [
      'PASS  http get 200',
      'PASS  http post body echoed',
      'PASS  http 100 KB body',
      'PASS  http utf8 body',
      'PASS  http untrusted certificate refused',
      'PASS  http read timeout',
      'PASS  http refuses the file channel',
      'PASS  ws echo text',
      'PASS  ws echo escapes',
      'PASS  ws echo binary',
      'PASS  ws fragment reassembly',
      'PASS  ws 200 KB both ways',
      'PASS  ws 200 KB from server',
      'PASS  ws utf8 message',
      'PASS  ws ping answered silently',
      'PASS  ws close code from server',
      'PASS  ws handle cap',
      'PASS  ws cleartext echo',
      'PASS  hold without an Activity',
    ]) {
      assert.ok(log.includes(line), `missing "${line}" in:\n${log.slice(-4000)}`);
    }

    // The server's own record, not the client's word for it: a pong for the ping it sent, every
    // client frame masked, and a handshake that carried a key.
    const entries = readLog(dir);
    const frames = entries.filter((e) => e.kind === 'ws-frame');
    const pong = frames.find((f) => f.opcode === 0xa && f.text === 'are-you-there');
    assert.ok(pong, 'the server must have received a pong carrying the ping payload');
    assert.ok(frames.length > 0 && frames.every((f) => f.masked === true), 'every client frame must be masked (RFC 6455 5.3)');
    const handshakes = entries.filter((e) => e.kind === 'ws-handshake');
    assert.ok(handshakes.length > 0 && handshakes.every((h) => typeof h.key === 'string' && h.key.length > 0), 'every handshake must carry Sec-WebSocket-Key');
    const httpCalls = entries.filter((e) => e.kind === 'http');
    assert.ok(httpCalls.some((c) => c.method === 'POST' && c.body === 'hello post'), 'the POST body must arrive at the server');
    assert.ok(httpCalls.some((c) => c.headers && c.headers.authorization === 'Bearer tok123'), 'the request header must arrive at the server');

    t.diagnostic(`network harness: ${n} checks, 0 failed; ${frames.length} WebSocket frames, ${httpCalls.length} HTTPS requests`);
  } finally {
    if (server) server.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
});

// A guard on the harness itself: it must fail when the thing it checks is absent. A suite that
// reports pass=N fail=0 whether or not the server is there is a suite that proves nothing.
test('the harness fails when the server is not there', { timeout: 300000 }, async (t) => {
  const jc = compiler();
  if (!jc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the network harness');
  if (!has('java')) return t.skip('no java here');
  const dir = mkdtempSync(join(tmpdir(), 'ruu-net-dead-'));
  try {
    const classes = join(dir, 'classes');
    const srcs = [join(wrapperDir, 'Bridge.java'), join(wrapperDir, 'Net.java'), join(root, 'tests/net/NetHarness.java')];
    const build = spawnSync(jc.cmd, [...jc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn', '-d', classes, ...srcs], { encoding: 'utf8' });
    assert.equal(build.status, 0, `compiling failed:\n${build.stdout}${build.stderr}`);
    const dead = await freePort();
    const run = spawnSync('java', ['-cp', classes, 'dev.ruu.app0.NetHarness',
      `https://127.0.0.1:${dead}`, `https://127.0.0.1:${dead}`, `wss://127.0.0.1:${dead}`, `ws://127.0.0.1:${dead}`, join(dir, 'none.pem')],
      { encoding: 'utf8', timeout: 180000 });
    const log = String(run.stdout) + String(run.stderr);
    const last = log.trim().split('\n').pop() || '';
    assert.match(last, /^pass=\d+ fail=[1-9]\d*$/, `with no server the harness must report failures, got "${last}":\n${log.slice(-2000)}`);
    assert.notEqual(run.status, 0, 'a failing harness must exit non-zero');
    writeFileSync(join(dir, 'done'), 'ok');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
