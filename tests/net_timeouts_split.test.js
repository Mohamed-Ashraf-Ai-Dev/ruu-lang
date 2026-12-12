// The two-budget net:: calls: a connect budget and a read budget, and a code that says which one ran
// out. The one-budget calls must be untouched, so the same stalling server is asked twice - once with
// http_get_ms and once with http_get_timeouts - and the two answer with different codes.
//
// The children are spawned asynchronously because the server lives in this process: spawnSync would
// block the event loop that has to answer the request.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-nettimeouts2-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, ...(ZIG ? { RUU_ZIG: ZIG } : {}) };

const run = (cmd, args) => new Promise((resolve) => {
  const p = spawn(cmd, args, { env });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (status) => resolve({ status, stdout: out, stderr: err }));
});

// One server, two paths: /fast answers at once, /stall sends the headers and then nothing, which is
// the case a program cannot tell from a dead server unless the code says so.
const server = net.createServer((sock) => {
  sock.on('data', (buf) => {
    const path = /^[A-Z]+ (\S+)/.exec(buf.toString('latin1'))?.[1] ?? '/';
    if (path === '/fast') { sock.end('HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nbody'); return; }
    sock.write('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n'); // headers, then silence
  });
  sock.on('error', () => {});
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
test.after(() => server.close());
// A port nothing is listening on: bound, then closed, so a connect is refused rather than waited out.
const REFUSED = await new Promise((r) => {
  const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); });
});

const program = (name, body) => {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, `fn main() {\n${body}\n}\n`);
  return f;
};
const show = (call) => `  match ${call} {\n    Ok(t) => { print("ok " + t) }\n    Err(e) => { print("err " + e.code) }\n  }`;

const cases = [
  {
    name: 'fast',
    src: program('fast', show(`net::http_get_timeouts("http://127.0.0.1:${port}/fast", 2000, 2000)`)),
    expected: 'ok body\n',
  },
  {
    name: 'stall-split',
    src: program('stall', show(`net::http_get_timeouts("http://127.0.0.1:${port}/stall", 2000, 200)`)),
    expected: 'err net::read_timeout\n',
  },
  {
    name: 'stall-one-budget',
    src: program('stall1', show(`net::http_get_ms("http://127.0.0.1:${port}/stall", 200)`)),
    expected: 'err std::timeout\n',
  },
  {
    name: 'refused',
    src: program('refused', show(`net::http_get_timeouts("http://127.0.0.1:${REFUSED}/", 5000, 5000)`)),
    expected: 'err net::connect\n',
  },
  {
    name: 'bad-waits',
    src: program('badwaits', [
      show(`net::http_get_timeouts("http://127.0.0.1:${port}/fast", 0, 2000)`),
      show(`net::http_get_timeouts("http://127.0.0.1:${port}/fast", 2000, 700000)`),
    ].join('\n')),
    expected: 'err std::bad_arg\nerr std::bad_arg\n',
  },
];

for (const c of cases) {
  test(`interpreter: ${c.name}`, async () => {
    const r = await run(process.execPath, [ruu, 'run', '--net-allow=127.0.0.1', c.src]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, c.expected);
  });
  test(`js: ${c.name}`, async () => {
    const out = join(dir, `js-${c.name}`);
    const b = await run(process.execPath, [ruu, 'build', '--backend=js', '--net-allow=127.0.0.1', `--out=${out}`, c.src]);
    assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
    const r = await run(process.execPath, [join(out, 'program.mjs')]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, c.expected);
  });
  test(`llvm: ${c.name}`, { skip: !ZIG && 'needs RUU_ZIG' }, async () => {
    const out = join(dir, `llvm-${c.name}`);
    const b = await run(process.execPath, [ruu, 'build', '--backend=llvm', '--net-allow=127.0.0.1', `--out=${out}`, c.src]);
    assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
    const r = await run(join(out, 'program'), []);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, c.expected);
  });
}
