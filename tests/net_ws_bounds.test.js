import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// WHERE THE PLAIN-WS CLIENT STOPS, at each byte a peer can stop at.
//
// Four cases, and they are the boundaries rather than the happy path, because the happy path was
// already covered by tests/net_tcp.test.js and the failure modes are what a caller has to tell apart:
//
//   EOF inside the HTTP header   -> the handshake read failed (net::io). Not a timeout: something was
//                                   read and then the peer went away, which is a different answer.
//   EOF inside the payload       -> the connection closed mid-frame (net::io), and NOT a message: a
//                                   frame that promised ten bytes and delivered three is not a short
//                                   message, it is no message.
//   timeout at a frame boundary  -> std::timeout. This is the only one of the four that IS a timeout,
//                                   and a caller retries this one.
//   timeout mid-frame            -> net::io with a message that says it stalled, NOT std::timeout.
//                                   The peer did not close, so telling a caller "closed" or "timeout"
//                                   would send it looking for the wrong recovery.
//   the same, in the length or   -> net::io naming the field. Every read inside a frame follows the one
//   the mask key                    rule: a stall is not a close and neither is a frame-boundary timeout.
//
// The server is tests/net/ws_bounds_server.mjs, a real process: it binds port 0, prints the port it
// got, and each route stops at exactly one byte boundary. Readiness is that printed line, polled -
// never a sleep, so the test cannot pass by being slow enough.
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const dir = mkdtempSync(join(tmpdir(), 'ruu-ws-bounds-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const skip = !ZIG && 'needs RUU_ZIG';

let PORT;
let server;

test.before(async () => {
  server = spawn(process.execPath, [join('tests', 'net', 'ws_bounds_server.mjs')],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  // Poll the readiness line: the server prints its OS-chosen port once it is listening.
  PORT = await new Promise((resolve, reject) => {
    let acc = '';
    const t = setTimeout(() => reject(new Error('the ws test server did not report a port within 10 s: ' + acc)), 10000);
    server.stdout.on('data', (d) => {
      acc += String(d);
      const nl = acc.indexOf('\n');
      if (nl < 0) return;
      clearTimeout(t);
      resolve(JSON.parse(acc.slice(0, nl)).port);
    });
  });
  assert.equal(typeof PORT, 'number', 'the server reported a port');
});
test.after(() => { server?.kill(); });

const CASES = ['echo', 'header-eof', 'payload-eof', 'boundary-timeout', 'midframe-timeout', 'length-stall', 'mask-stall'];

test('plain ws: the four ways a peer stops, each told apart', { skip }, () => {
  const file = join(dir, 'p.ruu');
  const body = CASES.map((name) => `
  match net::ws_connect("ws://127.0.0.1:${PORT}/${name}") {
    Ok(fd) => {
      match net::ws_recv_text(fd) {
        Ok(s) => print("case ${name} ok " + s),
        Err(e) => print("case ${name} err " + e.code + " " + e.message),
      }
      net::ws_close(fd);
    }
    Err(e) => print("case ${name} connect " + e.code + " " + e.message),
  }`).join('\n');
  writeFileSync(file, `fn main() {\n${body}\n}\n`);
  const out = join(dir, 'build');
  const b = spawnSync('node', ['bin/ruu.js', 'build', file, '--backend=llvm', '--net-allow=127.0.0.1', `--out=${out}`],
    { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-1200));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 180000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  console.log('observed:\n  ' + r.stdout.trim().split('\n').join('\n  '));
  const line = (name) => {
    const l = r.stdout.split('\n').find((x) => x.startsWith('case ' + name + ' '));
    assert.ok(l, `the program printed a line for ${name}: ${r.stdout}`);
    return l;
  };
  // The happy path, so a broken server cannot make the failure cases look right for the wrong reason.
  assert.match(line('echo'), /^case echo ok hello$/, line('echo'));
  // EOF inside the HTTP header: the CONNECT failed, because the handshake never completed - and it
  // failed on the read rather than waiting out a timeout, which is the distinction that matters.
  assert.match(line('header-eof'), /^case header-eof connect net::io the handshake read failed$/, line('header-eof'));
  // EOF inside the payload: no message, and not a timeout.
  assert.match(line('payload-eof'), /^case payload-eof err net::io the connection closed mid-frame$/, line('payload-eof'));
  // Timeout at a frame boundary: the one case that IS a timeout.
  assert.match(line('boundary-timeout'), /^case boundary-timeout err std::timeout /, line('boundary-timeout'));
  // Timeout mid-frame: NOT a timeout, and the message says it stalled rather than that the peer left.
  const mid = line('midframe-timeout');
  assert.match(mid, /^case midframe-timeout err net::io /, mid);
  assert.ok(!mid.includes('std::timeout'), 'a mid-frame stall must not report std::timeout: ' + mid);
  assert.match(mid, /stalled in its payload/, 'a mid-frame stall says it stalled: ' + mid);
  // The same rule for the two reads inside a frame header: a stall names the field it stalled in, and
  // it is not std::timeout. Both are reachable - /length-stall is any peer that truncates the 127
  // length, /mask-stall is a peer that breaks RFC 6455 5.1 by masking, which the client still reads.
  for (const [name, field] of [['length-stall', 'length'], ['mask-stall', 'mask key']]) {
    const l = line(name);
    assert.match(l, new RegExp('^case ' + name + ' err net::io '), l);
    assert.ok(!l.includes('std::timeout'), name + ' must not report std::timeout: ' + l);
    assert.match(l, new RegExp('stalled in its ' + field), name + ' names the field it stalled in: ' + l);
  }
});
