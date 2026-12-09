import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { parseUrl, parseReply, buildRequest } from '../std/network.js';
import { BadArg } from '../std/values.js';

// net:: speaks plain http to hosts named with --net-allow, and nothing else. The server runs in a
// separate process because the client call blocks its own process until the reply arrives.

const dir = mkdtempSync(join(tmpdir(), 'ruu-net-'));
// The ports are the kernel's: both servers below bind 0 and report what they were given. A port
// derived from the pid is not private to this file - 18300 + pid%500 + 1000 lands inside
// network_limits' and net_tcp's ranges - and a collision takes the whole file down with
// EADDRINUSE before a single test runs. tests/ports.test.js is the check that keeps it that way.
let PORT;
let BAD_PORT;
let server;

test.before(async () => {
  const src = `
    const http = require('http'); const net = require('net');
    const srv = http.createServer((q, r) => {
      let b = ''; q.on('data', (d) => b += d); q.on('end', () => {
        if (q.url === '/hello') { r.writeHead(200); r.end('hello world'); }
        else if (q.url === '/echo') { r.writeHead(200); r.end(q.method + ':' + b + ':' + q.headers.host + ':' + q.httpVersion + ':' + q.headers['user-agent'] + ':' + q.headers['content-type'] + ':' + q.headers['content-length']); }
        else if (q.url === '/chunk') { r.writeHead(200, { 'Transfer-Encoding': 'chunked' }); r.write('hello '); r.end('world'); }
        else if (q.url === '/bin') { r.writeHead(200); r.end(Buffer.from([0x68, 0xff, 0x69])); }
        else { r.writeHead(404); r.end('no'); }
      });
    });
    const bad = net.createServer((s) => { s.end('garbage reply'); });
    let up = 0;
    const report = () => { if (++up < 2) return; console.log(JSON.stringify({ port: srv.address().port, bad: bad.address().port })); };
    srv.listen(0, '127.0.0.1', report);
    bad.listen(0, '127.0.0.1', report);
  `;
  server = spawn(process.execPath, ['-e', src], { stdio: ['ignore', 'pipe', 'inherit'] });
  const first = await new Promise((res) => server.stdout.once('data', res));
  ({ port: PORT, bad: BAD_PORT } = JSON.parse(String(first)));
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
  show(net::http_get("http://127.0.0.1:${PORT}/hello"));
  show(net::http_post("http://127.0.0.1:${PORT}/echo", "ping"));
  show(net::http_get("http://127.0.0.1:${PORT}/missing"));
  show(net::http_get("http://127.0.0.1:${PORT}/bin"));
  show(net::http_get("https://127.0.0.1:${PORT}/hello"));
  show(net::http_get("http://example.com/"));
  show(net::http_get("ftp://x"));
  show(net::http_get("nonsense"));
  show(net::http_get("http://127.0.0.1:1/"));
  show(net::http_get("http://127.0.0.1:${PORT}/a b"));
  show(net::http_get("http://127.0.0.1:99999/"));
  show(net::http_get("http://127.0.0.1:${BAD_PORT}/"));
}
`;
const file = join(dir, 'p.ruu');
const ruu = (args) => spawnSync(process.execPath, ['bin/ruu.js', ...args], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: process.env.RUU_ZIG ?? '' } });

const expect = () => [
  'ok hello world',
  `ok POST:ping:127.0.0.1:${PORT}:1.0:ruu:text/plain; charset=utf-8:4`,
  'err net::status: HTTP 404',
  'err net::not_utf8: the body is not valid UTF-8 text without NUL bytes',
  // A plain HTTP server on the port, so the handshake fails: the interpreter and the js backend
  // now speak https through Node's TLS client, and this is what a wrong server looks like.
  `err net::tls: the TLS handshake with 127.0.0.1:${PORT} failed`,
  'err net::denied: host not allowed: example.com (allow it with --net-allow=example.com)',
  "err net::unsupported_scheme: the scheme 'ftp' is not supported, only http and https",
  'err net::bad_url: the url must look like http://host[:port]/path',
  'err net::connect: could not connect to 127.0.0.1:1',
  'err net::bad_url: the path contains a space, control or non-ASCII character',
  'err net::bad_url: the port must be 1..65535',
  'err net::protocol: the reply is not an HTTP response',
].join('\n') + '\n';

test('the interpreter reaches an allowed host and reports every failure with a stable code', () => {
  writeFileSync(file, program());
  const r = ruu(['run', '--net-allow=127.0.0.1', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, expect());
});

test('without --net-allow every call is denied and no socket is opened', () => {
  writeFileSync(file, program());
  const r = ruu(['run', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.split('\n')[0], /^err net::denied: host not allowed: 127\.0\.0\.1 \(allow it with --net-allow=127\.0\.0\.1\)$/);
  assert.equal(r.stdout.split('\n')[1], r.stdout.split('\n')[0]);
});

test('a program argument can never grant network access', () => {
  writeFileSync(file, program());
  const r = ruu(['run', file, '--', '--net-allow=127.0.0.1']);
  assert.match(r.stdout.split('\n')[0], /^err net::denied/);
});

test('an allowed name is not widened to other hosts', () => {
  writeFileSync(file, program());
  const r = ruu(['run', '--net-allow=localhost', file]);
  assert.match(r.stdout.split('\n')[0], /^err net::denied: host not allowed: 127\.0\.0\.1/);
});

test('the js backend gives the interpreter\'s output, and bakes the allow list at build time', () => {
  writeFileSync(file, program());
  const out = join(dir, 'js');
  const b = ruu(['build', '--backend=js', '--net-allow=127.0.0.1', `--out=${out}`, file]);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.stdout, expect());
  const out2 = join(dir, 'js2');
  assert.equal(ruu(['build', '--backend=js', `--out=${out2}`, file]).status, 0);
  const d = spawnSync(process.execPath, [join(out2, 'program.mjs')], { encoding: 'utf8' });
  assert.match(d.stdout.split('\n')[0], /^err net::denied/);
});

const haveZig = !!process.env.RUU_ZIG;
test('the native llvm backend gives the interpreter\'s output, except https speaks TLS', { skip: !haveZig && 'RUU_ZIG is not set' }, () => {
  writeFileSync(file, program());
  const out = join(dir, 'll');
  const b = ruu(['build', '--backend=llvm', '--net-allow=127.0.0.1', `--out=${out}`, file]);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), { encoding: 'utf8' });
  // All three surfaces speak https, fail a plain-HTTP server's handshake the same way, and say the
  // same sentence about it, so every line is identical: no per-backend exception on this one.
  assert.equal(r.stdout, expect());
});

test('the wasm backend refuses net:: by name', { skip: !haveZig && 'RUU_ZIG is not set' }, () => {
  writeFileSync(file, program());
  const b = ruu(['build', '--backend=wasm', `--out=${join(dir, 'wa')}`, file]);
  assert.notEqual(b.status, 0);
  assert.match(b.stderr, /'net::http_get' is not in this build target/);
});

test('url parsing, request bytes and reply parsing', () => {
  assert.deepEqual(parseUrl('HTTP://Example.COM:8080/a?b=1#frag'), { host: 'example.com', port: 8080, path: '/a?b=1', scheme: 'http' });
  assert.deepEqual(parseUrl('http://h?x=1'), { host: 'h', port: 80, path: '/?x=1', scheme: 'http' });
  assert.deepEqual(parseUrl('https://h/'), { host: 'h', port: 443, path: '/', scheme: 'https' });
  assert.throws(() => parseUrl('http://[::1]/'), (e) => e instanceof BadArg && e.code === 'net::bad_url');
  const req = buildRequest('POST', { host: 'h', port: 81, path: '/p' }, 'é').toString('latin1');
  assert.equal(req, 'POST /p HTTP/1.0\r\nHost: h:81\r\nUser-Agent: ruu\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 2\r\n\r\n\u00c3\u00a9');
  assert.equal(parseReply(Buffer.from('HTTP/1.1 200 OK\r\nX: y\r\n\r\nbody')), 'body');
  assert.throws(() => parseReply(Buffer.from('HTTP/1.1 301 Moved\r\n\r\n')), (e) => e.code === 'net::status' && e.message === 'HTTP 301');
  assert.throws(() => parseReply(Buffer.from('nope')), (e) => e.code === 'net::protocol');
});

test('a chunked reply is refused with net::protocol on every backend, a plain one still works', { skip: !haveZig && 'llvm and wasm need zig' }, () => {
  const prog = join(dir, 'chunk.ruu');
  writeFileSync(prog, `fn show(r: Result<string>) {
  match r {
    Ok(s) => print("ok " + s),
    Err(e) => print("err " + e.code),
  }
}
fn main() {
  show(net::http_get("http://127.0.0.1:${PORT}/chunk"));
  show(net::http_get("http://127.0.0.1:${PORT}/hello"));
}
`);
  const want = 'err net::protocol\nok hello world\n';
  const i = ruu(['run', '--net-allow=127.0.0.1', prog]);
  assert.equal(i.stdout, want, i.stderr);
  const bj = ruu(['build', prog, '--net-allow=127.0.0.1', '--out=' + join(dir, 'cj')]);
  assert.equal(bj.status, 0, bj.stderr);
  assert.equal(spawnSync(process.execPath, [join(dir, 'cj/program.mjs')], { encoding: 'utf8' }).stdout, want, 'js');
  const bl = ruu(['build', prog, '--backend=llvm', '--net-allow=127.0.0.1', '--out=' + join(dir, 'cl')]);
  assert.equal(bl.status, 0, bl.stderr);
  assert.equal(spawnSync(join(dir, 'cl/program'), { encoding: 'utf8' }).stdout, want, 'llvm');
});

// http:: (compiler/stdruu/http.ruu) keeps the whole reply, so a 404 is a reply rather than an
// error and a body that is not text stays bytes. The transport is the one net:: uses; the parser
// is Ruu, so every backend that has sockets prints the same lines.
const httpModule = () => `
import http;
import httpmsg;

fn body_of(r: &httpmsg::Response) -> string {
  match http::body_text(r) {
    Ok(s) => { return s; }
    Err(e) => { return "[" + e.code + "]"; }
  }
  return "";
}

fn show(r: Result<httpmsg::Response>) {
  match r {
    Ok(res) => { print("status " + to_string(res.status) + " " + res.reason + " body " + body_of(&res)); }
    Err(e) => { print("err " + e.code + ": " + e.message); }
  }
}

fn main() {
  show(http::get("http://127.0.0.1:${PORT}/hello"));
  show(http::post("http://127.0.0.1:${PORT}/echo", "ping"));
  show(http::get("http://127.0.0.1:${PORT}/missing"));
  show(http::get("http://127.0.0.1:${PORT}/bin"));
  show(http::get("http://example.com/"));
}
`;
const httpExpect = () => [
  'status 200 OK body hello world',
  `status 200 OK body POST:ping:127.0.0.1:${PORT}:1.0:ruu:text/plain; charset=utf-8:4`,
  'status 404 Not Found body no',
  'status 200 OK body [httpmsg::not_utf8]',
  'err net::denied: host not allowed: example.com (allow it with --net-allow=example.com)',
].join('\n') + '\n';

test('the http module keeps the status, the reason and a body that is not text', () => {
  const f = join(dir, 'http-module.ruu');
  writeFileSync(f, httpModule());
  const r = ruu(['run', '--net-allow=127.0.0.1', f]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, httpExpect());
  const out = join(dir, 'http-js');
  const b = ruu(['build', '--backend=js', '--net-allow=127.0.0.1', `--out=${out}`, f]);
  assert.equal(b.status, 0, b.stderr);
  const j = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(j.stdout, httpExpect());
});

test('the native http module gives the interpreter\'s lines', { skip: !haveZig && 'RUU_ZIG is not set' }, () => {
  const f = join(dir, 'http-module-native.ruu');
  writeFileSync(f, httpModule());
  const out = join(dir, 'http-llvm');
  const b = ruu(['build', '--backend=llvm', '--net-allow=127.0.0.1', `--out=${out}`, f]);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), { encoding: 'utf8' });
  assert.equal(r.stdout, httpExpect());
});

// The split, proved rather than asserted: the parser alone builds and runs on wasm, and the module
// that carries the transport is still refused there by name. Both in one test, so neither can
// regress without the other being noticed.
test('wasm builds the pure parser and refuses the module that carries the transport', { skip: !haveZig && 'RUU_ZIG is not set' }, () => {
  const p = join(dir, 'wasm-parse.ruu');
  writeFileSync(p, `
import httpmsg;
fn main() {
  match httpmsg::parse(binary::from_utf8("HTTP/1.1 204 No Content\\r\\nX-Test: yes\\r\\n\\r\\n")) {
    Ok(r) => { print(to_string(r.status) + " " + r.reason + " " + (httpmsg::header(&r, "x-test") ?? "none")) }
    Err(e) => { print(e.code) }
  }
}
`);
  const out = join(dir, 'wa-parse');
  const b = ruu(['build', '--backend=wasm', `--out=${out}`, p]);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.stdout.trim(), '204 No Content yes');

  const f = join(dir, 'wasm-http.ruu');
  writeFileSync(f, `
import http;
fn main() {
  match http::parse(binary::from_utf8("HTTP/1.1 204 No Content\\r\\n\\r\\n")) {
    Ok(r) => { print(to_string(r.status)) }
    Err(e) => { print(e.code) }
  }
}
`);
  const bad = ruu(['build', '--backend=wasm', `--out=${join(dir, 'wa-http')}`, f]);
  assert.notEqual(bad.status, 0, 'import http must not build for wasm');
  assert.match(bad.stderr, /'net::_fetch_raw' is not in this build target/);
});
