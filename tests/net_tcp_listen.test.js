import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createServer, Socket } from 'node:net';
import { llvmInternals } from '../compiler/backend/llvm.js';

// net:: as a server: tcp_listen, tcp_accept, tcp_recv_ms, local_ip, and fs::append_bytes, which a
// program that writes what it received needs.
//
// The shape of every proof here is the same as net_tcp.test.js: the OTHER end is node's own socket,
// never Ruu talking to Ruu. A program that listens to itself proves its own reading of the protocol.
// The port is the kernel's: a node server binds 0, reports the port, and closes before the Ruu
// program binds the same number, so no test depends on a constant that another test might hold.
//
// The timeouts are the subject, not decoration. tcp_accept and tcp_recv_ms take the caller's budget
// because a program that draws calls them once a frame; a version that blocked for ten seconds
// would pass a "did it receive" assertion and still be the defect it was added to remove. So the
// empty-accept case asserts that the call RETURNS in about the budget it was given.

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const dir = mkdtempSync(join(tmpdir(), 'ruu-listen-'));
const file = join(dir, 'p.ruu');
const ruu = (args) => spawnSync(process.execPath, ['bin/ruu.js', ...args], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: process.env.RUU_ZIG ?? '' } });

// A port the kernel just handed out and that nothing is holding any more.
function freePort() {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

const SERVER = (port, out) => `
fn main() {
  var failures: int64 = 0;
  let check = |cond: bool, what: string| -> int64 {
    if !cond { print("FAIL " + what); return 1; }
    return 0;
  };
  // The address a sender has to type. Loopback counts on a machine with no network.
  match net::local_ip() {
    Ok(ip) => { print("local_ip " + ip); failures = failures + check(string::byte_len(ip) > 6, "local_ip is an address"); }
    Err(e) => { print("local_ip err " + e.code); }
  }
  // An accept with nothing pending returns inside its own budget, not inside ten seconds.
  match net::tcp_listen(${port}) {
    Ok(l) => {
      print("listening ${port}");
      let t0 = time::now_millis();
      match net::tcp_accept(l, 60) {
        Ok(c) => { print("FAIL accept with no client connected"); net::tcp_close(c); failures = failures + 1; }
        Err(e) => {
          let spent = time::now_millis() - t0;
          failures = failures + check(e.code == "std::timeout", "empty accept is std::timeout");
          failures = failures + check(spent >= 40 && spent < 2000, "empty accept returns in its budget");
        }
      }
      // The real connection: node connects after it sees "listening", and this waits for it.
      var conn: int64 = -1;
      var tries: int64 = 0;
      while tries < 100 && conn < 0 {
        match net::tcp_accept(l, 100) {
          Ok(c) => { conn = c; }
          Err(e) => { tries = tries + 1; }
        }
      }
      failures = failures + check(conn >= 0, "a client was accepted");
      if conn >= 0 {
        match net::tcp_recv_ms(conn, 64, 3000) {
          Ok(b) => {
            match binary::to_utf8(b) {
              Ok(s) => { failures = failures + check(s == "ping", "received the client's ping"); }
              Err(e) => { print("FAIL utf8"); failures = failures + 1; }
            }
          }
          Err(e) => { print("FAIL recv: " + e.code + ": " + e.message); failures = failures + 1; }
        }
        // What a receiving app does with the bytes: append them to a file, then read the file back.
        match fs::append_bytes("received.txt", crypto::utf8("ab")) {
          Ok(u) => { failures = failures + 0; }
          Err(e) => { print("FAIL append 1: " + e.message); failures = failures + 1; }
        }
        match fs::append_bytes("received.txt", crypto::utf8("cd")) {
          Ok(u) => { }
          Err(e) => { print("FAIL append 2: " + e.message); failures = failures + 1; }
        }
        match fs::read_text("received.txt") {
          Ok(t) => { failures = failures + check(t == "abcd", "append_bytes appended in order"); }
          Err(e) => { print("FAIL read back: " + e.message); failures = failures + 1; }
        }
        match net::tcp_send(conn, crypto::utf8("pong")) {
          Ok(n) => { failures = failures + check(n == 4, "sent the reply"); }
          Err(e) => { print("FAIL send: " + e.message); failures = failures + 1; }
        }
        // A read with a budget that runs out: Err(std::timeout), and the peer is still there.
        let t1 = time::now_millis();
        match net::tcp_recv_ms(conn, 8, 80) {
          Ok(b) => { failures = failures + check(binary::len(b) == 0, "nothing to read reads empty"); }
          Err(e) => { failures = failures + check(e.code == "std::timeout", "quiet peer is std::timeout"); }
        }
        let spent2 = time::now_millis() - t1;
        failures = failures + check(spent2 < 2000, "the read returned in its budget");
        net::tcp_close(conn);
      }
      net::tcp_close(l);
    }
    Err(e) => { print("FAIL listen: " + e.code + ": " + e.message); failures = failures + 1; }
  }
  if failures > 0 { print("FAILURES: " + to_string(failures)); return; }
  print("ALL PASS");
}
`;

// Runs the server program and connects to it with node's own client.
//
// The client is started on a timer, NOT on the program's "listening" line: a program's stdout is
// block-buffered when it is a pipe, so the line that says the listener is up arrives when the
// process exits - after the accept loop gave up. Waiting for it made this test report a program
// that never accepted while the program was listening the whole time, which is the shape of
// failure this repository keeps finding: the instrument, not the subject. The 400 ms start is
// longer than the program needs to bind, and the empty-accept assertion (60 ms, first) is over
// before the client is allowed in.
function runAgainst(port, out, program) {
  return new Promise((resolve) => {
    writeFileSync(file, program);
    const built = ruu(['build', file, '--backend=llvm', `--out=${join(dir, 'bin')}`]);
    if (built.status !== 0) return resolve({ build: built, run: null, client: null });
    // cwd is the build directory: the runtime's filesystem root is the program's own directory, so a
    // path outside it is refused by design ("path escapes the filesystem root").
    const child = spawn(join(dir, 'bin', 'program'), [], { encoding: 'utf8', cwd: join(dir, 'bin') });
    let stdout = '';
    let clientSeen = null;
    child.stdout.on('data', (d) => { stdout += d; });
    const connect = (attempt) => {
      const sock = new Socket();
      sock.on('data', (b) => { clientSeen = b.toString('utf8'); });
      sock.on('error', () => { if (attempt < 20) setTimeout(() => connect(attempt + 1), 100); });
      sock.connect(port, '127.0.0.1', () => { sock.write('ping'); setTimeout(() => sock.end(), 800); });
    };
    setTimeout(() => connect(0), 400);
    const killer = setTimeout(() => { try { child.kill(); } catch {} }, 20000);
    killer.unref();
    child.on('close', (code) => { clearTimeout(killer); resolve({ build: built, run: { code, stdout }, client: clientSeen }); });
  });
}

test('net server: a listener accepts node, receives, writes with append_bytes and answers', { skip: !ZIG && 'needs RUU_ZIG' }, async () => {
  const port = await freePort();
  const out = join(dir, 'bin', 'received.txt');
  const r = await runAgainst(port, out, SERVER(port, out));
  assert.equal(r.build.status, 0, (r.build.stdout + r.build.stderr).slice(-1200));
  assert.ok(r.run, 'the program never ran');
  assert.equal(r.run.code, 0, r.run.stdout);
  assert.match(r.run.stdout, /local_ip /);
  assert.match(r.run.stdout, /listening /);
  assert.equal(r.client, 'pong', `node received ${JSON.stringify(r.client)}`);
  assert.match(r.run.stdout, /ALL PASS/, r.run.stdout);
  assert.equal(readFileSync(out, 'utf8'), 'abcd');
});

test('net server: the interpreter refuses listen and accept by name', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  writeFileSync(file, `
fn main() {
  match net::tcp_listen(47811) {
    Ok(l) => print("FAIL listening"),
    Err(e) => print("err " + e.code + ": " + e.message),
  }
}
`);
  const r = ruu(['run', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /net::unsupported_backend: net::tcp_listen needs the llvm backend/);
});

test('net server: the js backend refuses listen by name too', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const out = join(dir, 'js');
  const b = ruu(['build', file, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /net::unsupported_backend: net::tcp_listen needs the llvm backend/);
});

test('--net-lan: a literal private address connects, a public one and a name are refused', { skip: !ZIG && 'needs RUU_ZIG' }, async () => {
  // The client half of the grant: the program connects to loopback (private), to a public literal,
  // and to a name. Only the first may pass with --net-lan.
  const srv = createServer((s) => { s.end('ok'); });
  const port = await new Promise((res) => srv.listen(0, '127.0.0.1', () => res(srv.address().port)));
  writeFileSync(file, `
fn main() {
  match net::tcp_connect("127.0.0.1", ${port}) {
    Ok(fd) => { print("loopback ok"); net::tcp_close(fd); }
    Err(e) => print("loopback err " + e.code),
  }
  match net::tcp_connect("8.8.8.8", 53) {
    Ok(fd) => { print("FAIL public connected"); net::tcp_close(fd); }
    Err(e) => print("public " + e.code),
  }
  match net::tcp_connect("localhost", ${port}) {
    Ok(fd) => { print("FAIL name connected"); net::tcp_close(fd); }
    Err(e) => print("name " + e.code),
  }
}
`);
  const withLan = join(dir, 'lan');
  const b = ruu(['build', file, '--backend=llvm', '--net-lan', `--out=${withLan}`]);
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(withLan, 'program'), [], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /loopback ok/);
  assert.match(r.stdout, /public net::denied/);
  assert.match(r.stdout, /name net::denied/);
  srv.close();

  // Without the flag the same loopback connect is denied, which is what makes the flag the grant.
  const plain = join(dir, 'plain');
  const b2 = ruu(['build', file, '--backend=llvm', `--out=${plain}`]);
  assert.equal(b2.status, 0, (b2.stdout + b2.stderr).slice(-800));
  const r2 = spawnSync(join(plain, 'program'), [], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /loopback err net::denied/);
});

test.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });
