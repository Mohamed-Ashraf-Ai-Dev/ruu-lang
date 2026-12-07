import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// net:: interactive sockets: dns_resolve, tcp_connect/send/recv/close and the ws:// client.
// wss (TLS) has its own file, tests/wss.test.js.
// Real on the llvm backend (host here; android links the same bionic socket calls). The
// interpreter and the js backend answer Err(net::unsupported_backend); wasm refuses the
// build by name. The servers run in a separate process (a TCP echo, a websocket echo that
// pings once and closes after the second message, and a dead port).

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const dir = mkdtempSync(join(tmpdir(), 'ruu-netsock-'));
// The ports are the kernel's: every server below binds 0 and reports what it was given. A port
// derived from the pid is not private to this file - 19400 + pid%500 + 1000 lands in the same
// numbers as net_timeout's 20300 + pid%500 whenever the residues differ by 100 - and a collision
// takes the whole file down with EADDRINUSE before a single test runs. tests/ports.test.js is the
// check that keeps it that way.
let TCP_PORT;
let SILENT_PORT;
let WS_PORT;
let server;

test.before(async () => {
  const src = `
    const net = require('net'); const crypto = require('crypto');
    const echo = net.createServer((s) => { s.on('data', (d) => s.write(d)); });
    const silent = net.createServer((s) => {
      s.on('data', (d) => s.destroy());
    });
    const ws = net.createServer((s) => {
      let shook = false; let buf = Buffer.alloc(0); let msgs = 0;
      s.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        if (!shook) {
          const t = buf.toString('latin1');
          const at = t.indexOf('\\r\\n\\r\\n');
          if (at < 0) return;
          const key = /sec-websocket-key:\\s*(\\S+)/i.exec(t)[1];
          const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
          // The 101 and the greeting go out in ONE write on purpose: a real server does exactly
          // that, the two coalesce into one segment, and a client that throws away the tail of
          // the handshake read loses the greeting and then waits for it until the timeout. That
          // is the bug this test exists to catch, so the reply is never split here.
          const g = Buffer.from('hello');
          s.write(Buffer.concat([
            Buffer.from('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + acc + '\\r\\n\\r\\n'),
            Buffer.from([0x81, g.length]), g,
          ]));
          shook = true; buf = buf.subarray(at + 4);
        }
        for (;;) {
          if (buf.length < 2) return;
          const fin = buf[0] & 0x80, op = buf[0] & 0x0f;
          let ln = buf[1] & 0x7f, off = 2;
          if (ln === 126) { if (buf.length < 4) return; ln = buf.readUInt16BE(2); off = 4; }
          else if (ln === 127) { if (buf.length < 10) return; ln = Number(buf.readBigUInt64BE(2)); off = 10; }
          const masked = buf[1] & 0x80;
          let mask = null;
          if (masked) { if (buf.length < off + 4) return; mask = buf.subarray(off, off + 4); off += 4; }
          if (buf.length < off + ln) return;
          let pay = buf.subarray(off, off + ln);
          if (masked) { const u = Buffer.alloc(ln); for (let i = 0; i < ln; i++) u[i] = pay[i] ^ mask[i % 4]; pay = u; }
          buf = buf.subarray(off + ln);
          if (op === 8) { s.end(); return; }
          if (op === 9) { s.write(Buffer.concat([Buffer.from([0x8a, pay.length]), pay])); continue; }
          msgs++;
          if (msgs === 1) {
            // ping first (client must pong silently), then the echo
            s.write(Buffer.concat([Buffer.from([0x89, 4]), Buffer.from('ping')]));
            const e = Buffer.concat([Buffer.from([0x81, pay.length]), pay]);
            s.write(e);
          } else {
            s.write(Buffer.concat([Buffer.from([0x88, 0])]));
          }
        }
      });
    });
    let up = 0;
    const report = () => { if (++up < 3) return; console.log(JSON.stringify({ tcp: echo.address().port, silent: silent.address().port, ws: ws.address().port })); };
    echo.listen(0, '127.0.0.1', report);
    silent.listen(0, '127.0.0.1', report);
    ws.listen(0, '127.0.0.1', report);
  `;
  server = spawn(process.execPath, ['-e', src], { stdio: ['ignore', 'pipe', 'inherit'] });
  const first = await new Promise((res) => server.stdout.once('data', res));
  ({ tcp: TCP_PORT, silent: SILENT_PORT, ws: WS_PORT } = JSON.parse(String(first)));
});
test.after(() => { server?.kill(); rmSync(dir, { recursive: true, force: true }); });

const program = () => `
fn show(r: Result<string>) {
  match r {
    Ok(s) => print("ok " + s),
    Err(e) => print("err " + e.code + ": " + e.message),
  }
}
fn main() {
  var failures: int64 = 0;
  let check = |cond: bool, what: string| -> int64 {
    if !cond { print("FAIL " + what); return 1; }
    return 0;
  };
  // dns: loopback resolves, a denied host does not
  match net::dns_resolve("127.0.0.1") {
    Ok(ip) => { failures = failures + check(ip == "127.0.0.1", "dns loopback"); }
    Err(e) => { print("FAIL dns: " + e.code + ": " + e.message); failures = failures + 1; }
  }
  match net::dns_resolve("example.com") {
    Ok(ip) => { print("FAIL dns denied host resolved"); failures = failures + 1; }
    Err(e) => { failures = failures + check(e.code == "net::denied", "dns denied code"); }
  }
  // tcp echo
  match net::tcp_connect("127.0.0.1", ${TCP_PORT}) {
    Ok(fd) => {
      match net::tcp_send(fd, crypto::utf8("ping")) {
        Ok(n) => { failures = failures + check(n == 4, "tcp sent"); }
        Err(e) => { print("FAIL tcp send: " + e.code + ": " + e.message); failures = failures + 1; }
      }
      match net::tcp_recv(fd, 64) {
        Ok(b) => {
          match binary::to_utf8(b) {
            Ok(s) => { failures = failures + check(s == "ping", "tcp echo"); }
            Err(e) => { print("FAIL tcp echo utf8"); failures = failures + 1; }
          }
        }
        Err(e) => { print("FAIL tcp recv: " + e.code + ": " + e.message); failures = failures + 1; }
      }
      net::tcp_close(fd);
      // after close the peer sees the end: a fresh connection that the server drops
      match net::tcp_connect("127.0.0.1", ${SILENT_PORT}) {
        Ok(fd2) => {
          match net::tcp_recv(fd2, 8) {
            Ok(b2) => { failures = failures + check(binary::len(b2) == 0, "tcp closed reads empty"); }
            Err(e2) => { failures = failures + check(e2.code == "std::timeout" || e2.code == "net::io", "tcp drop err"); }
          }
          net::tcp_close(fd2);
        }
        Err(e2) => { print("FAIL tcp connect2: " + e2.message); failures = failures + 1; }
      }
    }
    Err(e) => { print("FAIL tcp connect: " + e.code + ": " + e.message); failures = failures + 1; }
  }
  // tcp denied host
  match net::tcp_connect("example.com", 80) {
    Ok(fd) => { print("FAIL tcp denied host connected"); failures = failures + 1; }
    Err(e) => { failures = failures + check(e.code == "net::denied", "tcp denied code"); }
  }
  // websocket: greet frame, echo with an interleaved ping, then a clean close
  match net::ws_connect("ws://127.0.0.1:${WS_PORT}/chat") {
    Ok(fd) => {
      match net::ws_recv_text(fd) {
        Ok(s) => { failures = failures + check(s == "hello", "ws greet"); }
        Err(e) => { print("FAIL ws greet: " + e.code + ": " + e.message); failures = failures + 1; }
      }
      match net::ws_send_text(fd, "hi") {
        Ok(n) => { failures = failures + check(n == 2, "ws sent"); }
        Err(e) => { print("FAIL ws send: " + e.code + ": " + e.message); failures = failures + 1; }
      }
      match net::ws_recv_text(fd) {
        Ok(s) => { failures = failures + check(s == "hi", "ws echo after ping"); }
        Err(e) => { print("FAIL ws echo: " + e.code + ": " + e.message); failures = failures + 1; }
      }
      match net::ws_send(fd, crypto::utf8("x")) {
        Ok(n) => { }
        Err(e) => { print("FAIL ws send2: " + e.message); failures = failures + 1; }
      }
      match net::ws_recv(fd) {
        Ok(b) => { print("FAIL ws expected close"); failures = failures + 1; }
        Err(e) => { failures = failures + check(e.code == "net::closed", "ws close code"); }
      }
      net::ws_close(fd);
    }
    Err(e) => { print("FAIL ws connect: " + e.code + ": " + e.message); failures = failures + 1; }
  }
  // wss (TLS) is covered by tests/wss.test.js: a plain server here would hold this program
  // open for the whole 10 s handshake timeout, and this file is about the plain sockets.
  if failures > 0 { print("FAILURES: " + to_string(failures)); return; }
  print("ALL PASS");
}
`;

const file = join(dir, 'p.ruu');
const ruu = (args) => spawnSync(process.execPath, ['bin/ruu.js', ...args], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: process.env.RUU_ZIG ?? '' } });

const STUB = 'net::unsupported_backend: net::tcp_connect needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)';

test('net sockets: interpreter answers Err(net::unsupported_backend)', () => {
  writeFileSync(file, `
fn main() {
  match net::tcp_connect("127.0.0.1", 80) {
    Ok(fd) => print("FAIL connected"),
    Err(e) => print("err " + e.code + ": " + e.message),
  }
}
`);
  const r = ruu(['run', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(`err ${STUB}`), r.stdout);
});

test('net sockets: js backend answers the same Err(net::unsupported_backend)', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const out = join(dir, 'js');
  const b = ruu(['build', file, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(`err ${STUB}`), r.stdout);
});

test('net sockets: wasm backend refuses the build with a named error', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const out = join(dir, 'wasm');
  const b = ruu(['build', file, '--backend=wasm', `--out=${out}`]);
  assert.notEqual(b.status, 0, `wasm build should fail, stdout: ${b.stdout}`);
  const log = b.stdout + b.stderr;
  assert.match(log, /net::tcp_connect/);
  assert.match(log, /net:: needs sockets/);
});

test('net sockets: llvm build runs the full socket program', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  writeFileSync(file, program());
  const out = join(dir, 'llvm');
  const b = ruu(['build', file, '--backend=llvm', `--out=${out}`, '--net-allow=127.0.0.1']);
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
});
