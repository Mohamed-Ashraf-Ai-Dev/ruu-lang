// The network primitive from Ruu through the whole path: Ruu source, the extern, the real
// compiler/backend/android_bridge.c, a real JVM, Bridge.direct, Net.java, a real TLS socket, and a
// real WebSocket server. Nothing in the chain is a stand-in except the JVM (a desktop one, not ART)
// and the server (tests/net/server.mjs, written in JavaScript on Node's OpenSSL).
//
// This is the test the phone would run if there were a phone here. What it proves that the JVM
// harness cannot: the C string convention in both directions (pointer plus length in, malloc'd answer
// out), the escape table on both sides of the C boundary, the UTF-8 <-> modified UTF-8 conversion that
// carries an emoji, and android.ruu's own parsing of the answer frame.
//
// Skips, with a reason, when the machine has no Java compiler, no libjvm, no C compiler, no zig,
// openssl or keytool.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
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

function readLog(dir) {
  const p = join(dir, 'server.jsonl');
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8').split('\n').filter((l) => l.trim().length > 0).map((l) => {
    try { return JSON.parse(l); } catch { return { kind: 'unparsable', raw: l }; }
  });
}

function selfSigned(dir, name) {
  const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.crt`,
    '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, `openssl failed:\n${r.stdout}${r.stderr}`);
}

async function startServer(dir, ports) {
  const child = spawn(process.execPath, [join(root, 'tests/net/server.mjs'), dir, ...ports.map(String)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (readLog(dir).filter((l) => l.kind === 'listening').length >= ports.length) return child;
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  child.kill('SIGKILL');
  throw new Error(`the test server did not come up:\n${out}`);
}

test('a Ruu program does HTTPS and WebSocket through the C bridge on a host JVM', { timeout: 300000 }, async (t) => {
  const jc = compiler();
  if (!jc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the bridge network test');
  const jvm = process.env.RUU_JVM_LIB || '';
  if (!jvm || !existsSync(jvm)) return t.skip('set RUU_JVM_LIB to a libjvm.so to run the bridge network test');
  if (!has('cc')) return t.skip('no C compiler here: the fixture links android_bridge.c into the program');
  if (!has('openssl') || !has('keytool')) return t.skip('no openssl or keytool here: the test needs a certificate and a trust store');

  const dir = mkdtempSync(join(tmpdir(), 'ruu-netbridge-'));
  let server = null;
  try {
    selfSigned(dir, 'server');
    selfSigned(dir, 'untrusted');
    const ks = spawnSync('keytool', ['-importcert', '-noprompt', '-alias', 'ruu', '-file', join(dir, 'server.crt'),
      '-keystore', join(dir, 'trust.p12'), '-storetype', 'PKCS12', '-storepass', 'changeit'], { encoding: 'utf8' });
    assert.equal(ks.status, 0, `keytool failed:\n${ks.stdout}${ks.stderr}`);

    const [httpsPort, wssPort, wsPort, untrustedPort] = [await freePort(), await freePort(), await freePort(), await freePort()];
    server = await startServer(dir, [httpsPort, wssPort, wsPort, untrustedPort]);

    // The wrapper's Java, as the dex carries it.
    const classes = join(dir, 'classes');
    const buildJava = spawnSync(jc.cmd, [
      ...jc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', classes, join(wrapperDir, 'Bridge.java'), join(wrapperDir, 'Net.java'),
    ], { encoding: 'utf8' });
    assert.equal(buildJava.status, 0, `compiling Bridge.java and Net.java failed:\n${buildJava.stdout}${buildJava.stderr}`);

    // The real bridge and the host loader, one compiler on both sides of the C ABI.
    const objs = [];
    for (const [src, name, extra] of [
      [join(root, 'compiler/backend/android_bridge.c'), 'android_bridge', ['-DRUU_BRIDGE_HOST']],
      [join(root, 'tests/bridge_host/jvmhost.c'), 'jvmhost', []],
    ]) {
      const o = join(dir, `${name}.o`);
      const c = spawnSync('cc', ['-O2', '-c', ...extra, '-o', o, src], { encoding: 'utf8' });
      assert.equal(c.status, 0, `compiling ${name}.c failed:\n${c.stdout}${c.stderr}`);
      objs.push(o);
    }

    const bin = join(dir, 'bin');
    const build = spawnSync(process.execPath, [
      join(root, 'bin/ruu.js'), 'build', join(root, 'tests/net/net.ruu'), '--backend=llvm', '--target=host', '--cap=args',
      `--link=${objs[0]}`, `--link=${objs[1]}`, `--out=${bin}`,
    ], { encoding: 'utf8', env: process.env });
    assert.equal(build.status, 0, `building the Ruu program failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync(join(bin, 'program'), [
      `https://127.0.0.1:${httpsPort}`,
      `https://127.0.0.1:${untrustedPort}`,
      `wss://127.0.0.1:${wssPort}`,
      `ws://127.0.0.1:${wsPort}`,
    ], {
      encoding: 'utf8',
      timeout: 180000,
      env: {
        ...process.env,
        RUU_JVM_LIB: jvm,
        RUU_JVM_CLASSPATH: classes,
        RUU_JVM_OPTS: `-Djavax.net.ssl.trustStore=${join(dir, 'trust.p12')} -Djavax.net.ssl.trustStoreType=PKCS12 -Djavax.net.ssl.trustStorePassword=changeit`,
      },
    });
    const log = String(run.stdout) + String(run.stderr);

    const last = log.trim().split('\n').pop() || '';
    assert.match(last, /^pass=\d+ fail=0$/, `the program must end with pass=N fail=0, got "${last}":\n${log.slice(-4000)}`);
    assert.equal(run.status, 0, `the program failed:\n${log.slice(-4000)}`);
    assert.match(log, /^transport=direct$/m, 'the direct bridge must be in use, not the file channel');
    const n = Number((/pass=(\d+)/.exec(last) || [])[1]);
    assert.ok(n >= 20, `expected at least 20 checks, got ${n}`);

    for (const line of [
      'PASS  https get 200',
      'PASS  https post echo',
      'PASS  https request header',
      'PASS  https 404 status',
      'PASS  https 100 KB body',
      'PASS  https utf8 body',
      'PASS  https untrusted refused',
      'PASS  https bad url',
      'PASS  https read timeout',
      'PASS  ws echo text',
      'PASS  ws echo escapes',
      'PASS  ws echo binary',
      'PASS  ws fragments',
      'PASS  ws 200 KB from server',
      'PASS  ws close code',
      'PASS  ws ping is silent',
      'PASS  ws send after close',
      'PASS  ws cleartext echo',
    ]) {
      assert.ok(log.includes(line), `missing "${line}" in:\n${log.slice(-4000)}`);
    }

    // The server's own record: the tricky text arrived intact (so the escapes and the C conversion
    // agree), every client frame was masked, and the handshake carried a key.
    const entries = readLog(dir);
    const frames = entries.filter((e) => e.kind === 'ws-frame');
    assert.ok(frames.length > 0 && frames.every((f) => f.masked === true), 'every client frame must be masked');
    const tricky = 'a b%c\nd\te محمد \u{1F600}';
    assert.ok(frames.some((f) => f.opcode === 1 && f.text === tricky), 'the escaped text must arrive at the server unchanged');
    assert.ok(entries.some((e) => e.kind === 'http' && e.path === '/arabic'), 'the utf8 request must reach the server');
    const pong = frames.find((f) => f.opcode === 0xa && f.text === 'are-you-there');
    assert.ok(pong, 'the ping must have been answered with a pong');

    t.diagnostic(`Ruu -> C -> JNI -> Java: ${n} checks, 0 failed; ${frames.length} WebSocket frames`);
  } finally {
    if (server) server.kill('SIGKILL');
    rmSync(dir, { recursive: true, force: true });
  }
});
