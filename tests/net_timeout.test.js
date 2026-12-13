import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { skipWithoutZig } from './helpers/toolchain.js';

// The wait a net:: call takes, on every backend that has sockets. Six cases, each one a way a call
// can run out of time or must not:
//   a server that answers well inside the wait        -> Ok, the wait changes nothing
//   connect succeeds, the first byte never arrives    -> std::timeout (the case SO_SNDTIMEO misses)
//   headers arrive, then a gap longer than the wait   -> std::timeout, not a half reply
//   a port with nothing listening                     -> net::connect, never std::timeout
//   a wait of 0 and a wait of 700000                  -> std::bad_arg, before any socket opens
// The messages are pinned literally: a timeout names how long it waited, so a call that quietly
// used the 10 second default where the program asked for 200 ms fails here.
const dir = mkdtempSync(join(tmpdir(), 'ruu-nettimeout-'));
// The port is the kernel's: the server below binds 0 and reports what it was given, and the refused
// port is one this process bound and closed. A port derived from the pid is not private to this
// file - 20300 + pid%500 is the same number as net_tcp's 19400 + pid%500 + 1000 whenever the two
// residues differ by 100 - and a collision takes this whole file down with EADDRINUSE before a
// single test runs. tests/ports.test.js is the check that keeps it that way.
let PORT;
let REFUSED;
let server;

// A port nothing is listening on: bind 0, take the number, close it. The window between the close
// and the client's connect is the whole machine's, so it is as safe as the number it replaces and
// it cannot collide with another file's server.
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

test.before(async () => {
  const src = `
    const net = require('net');
    const srv = net.createServer((s) => {
      s.on('error', () => {});
      let buf = '';
      s.on('data', (d) => {
        buf += d.toString('latin1');
        if (!buf.includes('\\r\\n\\r\\n')) return;
        const path = buf.split(' ')[1];
        if (path === '/fast') { setTimeout(() => { s.end('HTTP/1.0 200 OK\\r\\nContent-Length: 4\\r\\n\\r\\nfast'); }, 50); }
        else if (path === '/gap') { s.write('HTTP/1.0 200 OK\\r\\n\\r\\n'); s.write('a'); setTimeout(() => s.end('b'), 1500); }
        // anything else: the connection is accepted and never answered
      });
    });
    srv.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ port: srv.address().port })));
  `;
  server = spawn(process.execPath, ['-e', src], { stdio: ['ignore', 'pipe', 'inherit'] });
  const first = await new Promise((res) => server.stdout.once('data', res));
  ({ port: PORT } = JSON.parse(String(first)));
  REFUSED = await freePort();
});
test.after(() => { server?.kill(); rmSync(dir, { recursive: true, force: true }); });

const BAD_WAIT = 'err std::bad_arg: the timeout must be a whole number of milliseconds from 1 to 600000';
const program = () => `
fn show(r: Result<string>) {
  match r {
    Ok(s) => print("ok " + s),
    Err(e) => print("err " + e.code + ": " + e.message),
  }
}
fn main() {
  show(net::http_get_ms("http://127.0.0.1:${PORT}/fast", 1000));
  show(net::http_post_ms("http://127.0.0.1:${PORT}/fast", "ping", 1000));
  show(net::http_get_ms("http://127.0.0.1:${PORT}/silent", 200));
  show(net::http_get_ms("http://127.0.0.1:${PORT}/gap", 300));
  show(net::http_get_ms("http://127.0.0.1:${REFUSED}/", 500));
  show(net::http_get_ms("http://127.0.0.1:${PORT}/fast", 0));
  show(net::http_get_ms("http://127.0.0.1:${PORT}/fast", 700000));
}
`;
const expected = () => [
  'ok fast',
  'ok fast',
  'err std::timeout: no complete response within 200 ms',
  'err std::timeout: no complete response within 300 ms',
  `err net::connect: could not connect to 127.0.0.1:${REFUSED}`,
  BAD_WAIT,
  BAD_WAIT,
].join('\n') + '\n';
const file = join(dir, 'p.ruu');
const ruu = (args) => spawnSync(process.execPath, ['bin/ruu.js', ...args], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: process.env.RUU_ZIG ?? '' }, maxBuffer: 1 << 26 });

test('interpreter: the wait covers connect, send and reply, and a bad wait never opens a socket', () => {
  writeFileSync(file, program());
  const r = ruu(['run', '--net-allow=127.0.0.1', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, expected());
});
test('js: same', () => {
  writeFileSync(file, program());
  const out = join(dir, 'js');
  assert.equal(ruu(['build', '--backend=js', '--net-allow=127.0.0.1', `--out=${out}`, file]).status, 0);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.stdout, expected());
});
test('llvm: same', { skip: skipWithoutZig() }, () => {
  writeFileSync(file, program());
  const out = join(dir, 'll');
  const b = ruu(['build', '--backend=llvm', '--net-allow=127.0.0.1', `--out=${out}`, file]);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), { encoding: 'utf8' });
  assert.equal(r.stdout, expected());
});

// The error codes the docs list for net:: are checked against the code that raises them, so a code
// can be renamed in one place and not the other. net::timeout is gone: a wait that runs out is
// std::timeout, and this is where the doc and the three implementations have to agree.
test('the documented net codes are the ones the code raises, and net::timeout is gone', async () => {
  const { readFileSync } = await import('node:fs');
  const doc = readFileSync(new URL('../docs/STDLIB.md', import.meta.url), 'utf8');
  const at = doc.indexOf('### network');
  const end = doc.indexOf('\n### ', at + 1);
  const section = doc.slice(at, end < 0 ? undefined : end);
  const codes = [...new Set([...section.matchAll(/`((?:net|std)::[a-z_]+)`/g)].map((m) => m[1]))];
  assert.ok(codes.includes('std::timeout'), 'the network section names std::timeout');
  assert.ok(!codes.includes('net::timeout'), 'net::timeout is not a code any more');
  const sources = ['../std/network.js', '../compiler/backend/runtime.js', '../compiler/backend/llvm.js']
    .map((p) => readFileSync(new URL(p, import.meta.url), 'utf8')).join('\n');
  const missing = codes.filter((c) => !sources.includes(`'${c}'`) && !sources.includes(`"${c}"`));
  assert.deepEqual(missing, []);
  // And the other direction: a code the code raises that the docs never name. A function name is
  // not a code, so the signatures say which strings are names and the rest are codes.
  const { SIGNATURES } = await import('../std/signatures.js');
  const raised = new Set([...sources.matchAll(/['"]((?:net|std)::[a-z_]+)['"]/g)].map((m) => m[1]));
  const undocumented = [...raised].filter((c) => c.startsWith('net::') && !(c in SIGNATURES) && !codes.includes(c));
  assert.deepEqual(undocumented, []);
  // One condition, one code: a bad argument is std::bad_arg wherever it happens, and "this backend
  // has none" is net::unsupported_backend. Both used to have a private spelling, which is how a
  // caller ends up catching the wrong namespace.
  assert.ok(!sources.includes('net::bad_arg'), 'a bad argument is std::bad_arg, not net::bad_arg');
  assert.ok(!sources.includes("'net::unsupported'") && !sources.includes('"net::unsupported"'), 'an unavailable backend is net::unsupported_backend');
});
