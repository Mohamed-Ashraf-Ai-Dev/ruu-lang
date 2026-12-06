import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

// The two limits net:: has, on every backend that has sockets: a reply over 16 MiB is
// net::too_large (a 3 MiB reply is fine), and a server that accepts and never answers is
// std::timeout after the 10 second default, and so is one that trickles bytes forever (the 10
// seconds is a total deadline, and the message names the wait).
const dir = mkdtempSync(join(tmpdir(), 'ruu-netlim-'));
const PORT = 19300 + (process.pid % 500);
const SILENT = PORT + 1000;
const TRICKLE = PORT + 2000;
let server;

test.before(async () => {
  const src = `
    const http = require('http'); const net = require('net');
    http.createServer((q, r) => {
      if (q.url === '/big') { r.writeHead(200); r.end(Buffer.alloc(3 * 1024 * 1024, 97)); }
      else { r.writeHead(200); r.end(Buffer.alloc(17 * 1024 * 1024, 97)); }
    }).listen(${PORT}, '127.0.0.1', () => console.log('up'));
    net.createServer((s) => { s.on('error', () => {}); }).listen(${SILENT}, '127.0.0.1');
    net.createServer((s) => { s.on('error', () => {}); const t = setInterval(() => s.write('x'), 400); s.on('close', () => clearInterval(t)); }).listen(${TRICKLE}, '127.0.0.1');
  `;
  server = spawn(process.execPath, ['-e', src], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res) => server.stdout.once('data', res));
});
test.after(() => { server?.kill(); rmSync(dir, { recursive: true, force: true }); });

const PROGRAM = `
fn show(r: Result<string>) {
  match r {
    Ok(s) => print("ok " + to_string(string::byte_len(s))),
    Err(e) => print("err " + e.code + ": " + e.message),
  }
}
fn main() {
  show(net::http_get("http://127.0.0.1:${PORT}/big"));
  show(net::http_get("http://127.0.0.1:${PORT}/huge"));
  show(net::http_get("http://127.0.0.1:${SILENT}/"));
  show(net::http_get("http://127.0.0.1:${TRICKLE}/"));
}
`;
const EXPECT = 'ok 3145728\nerr net::too_large: the reply is over 16 MiB\nerr std::timeout: no complete response within 10000 ms\nerr std::timeout: no complete response within 10000 ms\n';
const file = join(dir, 'p.ruu');
const ruu = (args) => spawnSync(process.execPath, ['bin/ruu.js', ...args], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: process.env.RUU_ZIG ?? '' }, maxBuffer: 1 << 26 });

test('interpreter: a 3 MiB reply works, 17 MiB is too_large, a silent server times out', () => {
  writeFileSync(file, PROGRAM);
  const r = ruu(['run', '--net-allow=127.0.0.1', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECT);
});
test('js: same', () => {
  writeFileSync(file, PROGRAM);
  const out = join(dir, 'js');
  assert.equal(ruu(['build', '--backend=js', '--net-allow=127.0.0.1', `--out=${out}`, file]).status, 0);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.stdout, EXPECT);
});
test('llvm: same', { skip: !process.env.RUU_ZIG && 'RUU_ZIG is not set' }, () => {
  writeFileSync(file, PROGRAM);
  const out = join(dir, 'll');
  const b = ruu(['build', '--backend=llvm', '--net-allow=127.0.0.1', `--out=${out}`, file]);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), { encoding: 'utf8' });
  assert.equal(r.stdout, EXPECT);
});
