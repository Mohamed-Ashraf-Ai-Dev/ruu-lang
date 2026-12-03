// net::ws_* over TLS: wss runs the same RFC 6455 client as ws, through the BearSSL client the
// https path already used. Proves a real handshake and echo, and that an untrusted issuer or a
// certificate for another name is refused before the Upgrade is ever sent.
//
// The certificates under tests/tls/ are the https fixtures (valid to 2126): ca.pem signs
// server.pem (DNS:localhost) and wrongname.pem (DNS:wrong.example).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createTlsServer } from 'node:tls';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const fixtures = new URL('./tls/', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-wss-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const caDir = join(dir, 'ca');
mkdirSync(caDir);
copyFileSync(join(fixtures, 'ca.pem'), join(caDir, 'ca.pem'));
const emptyCaDir = join(dir, 'no-ca');
mkdirSync(emptyCaDir);

const skip = !ZIG && 'needs RUU_ZIG';

// A wss server: the RFC 6455 handshake, then a greeting frame and an echo of every text frame.
function startWss(certName) {
  return new Promise((resolve) => {
    const server = createTlsServer({
      key: readFileSync(join(fixtures, `${certName}.key`)),
      cert: readFileSync(join(fixtures, `${certName}.pem`)),
    }, (sock) => {
      sock.on('error', () => {});
      let shook = false;
      let buf = Buffer.alloc(0);
      const frame = (op, payload) => Buffer.concat([Buffer.from([0x80 | op, payload.length]), payload]);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        if (!shook) {
          const head = buf.toString('latin1');
          const at = head.indexOf('\r\n\r\n');
          if (at < 0) return;
          const key = /sec-websocket-key:\s*(\S+)/i.exec(head)[1];
          const acc = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
          sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
          shook = true;
          buf = buf.subarray(at + 4);
          sock.write(frame(1, Buffer.from('hello')));
        }
        for (;;) {
          if (buf.length < 2) return;
          const op = buf[0] & 0x0f;
          let ln = buf[1] & 0x7f, off = 2;
          if (ln === 126) { if (buf.length < 4) return; ln = buf.readUInt16BE(2); off = 4; }
          else if (ln === 127) { if (buf.length < 10) return; ln = Number(buf.readBigUInt64BE(2)); off = 10; }
          const masked = buf[1] & 0x80;
          let mask = null;
          if (masked) { if (buf.length < off + 4) return; mask = buf.subarray(off, off + 4); off += 4; }
          if (buf.length < off + ln) return;
          let pay = Buffer.from(buf.subarray(off, off + ln));
          if (masked) for (let i = 0; i < ln; i++) pay[i] ^= mask[i % 4];
          buf = buf.subarray(off + ln);
          if (op === 8) { sock.end(); return; }
          if (op === 9) { sock.write(frame(10, pay)); continue; }
          if (op === 1) sock.write(frame(1, pay));
        }
      });
    });
    server.on('tlsClientError', () => {});
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function build(port) {
  const src = join(dir, `wss_${port}.ruu`);
  writeFileSync(src, [
    'fn check(c: bool, what: string) -> int64 {',
    '  if c { return 0; }',
    '  print("FAIL " + what);',
    '  return 1;',
    '}',
    'fn main() {',
    '  var failures: int64 = 0;',
    `  match net::ws_connect("wss://localhost:${port}/chat") {`,
    '    Ok(fd) => {',
    '      match net::ws_recv_text(fd) {',
    '        Ok(t) => { failures = failures + check(t == "hello", "greeting is hello, got " + t); }',
    '        Err(e) => { print("FAIL greeting: " + e.code + ": " + e.message); failures = failures + 1; }',
    '      }',
    '      match net::ws_send_text(fd, "echo me") {',
    '        Ok(n) => { failures = failures + check(n == 7, "send reports 7 bytes"); }',
    '        Err(e) => { print("FAIL send: " + e.code + ": " + e.message); failures = failures + 1; }',
    '      }',
    '      match net::ws_recv_text(fd) {',
    '        Ok(t) => { failures = failures + check(t == "echo me", "echo, got " + t); }',
    '        Err(e) => { print("FAIL echo: " + e.code + ": " + e.message); failures = failures + 1; }',
    '      }',
    '      net::ws_close(fd);',
    '      match net::ws_recv(fd) {',
    '        Ok(b) => { failures = failures + 1; print("FAIL expected the socket to be closed"); }',
    '        Err(e) => { failures = failures + check(e.code == "net::closed" || e.code == "net::io", "a closed socket refuses reads"); }',
    '      }',
    '      if failures > 0 { print("FAILURES: " + to_string(failures)); return; }',
    '      print("ALL PASS");',
    '    }',
    '    Err(e) => { print("CONNECT ERR " + e.code); }',
    '  }',
    '}',
    '',
  ].join('\n'));
  const out = join(dir, `wss_${port}`);
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', '--net-allow=localhost', `--out=${out}`], {
    env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 180000,
  });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  return join(out, 'program');
}

// The wss server lives in this process, so the program must be spawned asynchronously:
// spawnSync would block this event loop and the server could never answer the handshake.
function run(program, caEnv) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, [], { env: { ...process.env, RUU_TLS_CA_DIR: caEnv } });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('program timed out')); }, 60000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout: out.trim(), stderr: err }); });
  });
}

test('wss: a trusted certificate connects, receives, echoes and closes', { skip }, async () => {
  const server = await startWss('server');
  try {
    const program = build(server.address().port);
    const r = await run(program, caDir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'ALL PASS');
  } finally {
    server.close();
  }
});

test('wss: an untrusted issuer is refused before the Upgrade', { skip }, async () => {
  const server = await startWss('server');
  try {
    const program = build(server.address().port);
    const r = await run(program, emptyCaDir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'CONNECT ERR net::tls');
  } finally {
    server.close();
  }
});

test('wss: a certificate for another name is refused', { skip }, async () => {
  const server = await startWss('wrongname');
  try {
    const program = build(server.address().port);
    const r = await run(program, caDir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'CONNECT ERR net::tls');
  } finally {
    server.close();
  }
});
