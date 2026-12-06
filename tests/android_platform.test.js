// Host test of compiler/stdruu/android.ruu against a stand-in for the wrapper's file bridges.
// Verifies the Ruu side of the protocol only; the real Java wrapper must be run on a device.
import { readyOnStdout } from './_rununtil.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';

const ZIG = process.env.RUU_ZIG;
test('android platform module over the file bridge', { skip: !ZIG && 'needs RUU_ZIG' }, async () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-android-'));
  writeFileSync(join(d, 'sleep.c'), '#include <time.h>\nvoid ruu_gfx_sleep(long long ms){struct timespec t={ms/1000,(ms%1000)*1000000L};nanosleep(&t,0);}\n');
  const cc = spawnSync(ZIG, ['cc', '-c', join(d, 'sleep.c'), '-o', join(d, 'sleep.o')]);
  assert.equal(cc.status, 0, String(cc.stderr));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./android_platform/platform.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${join(d, 'sleep.o')}`, '--fs-open', '--cap=env'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const srv = http.createServer((q, r) => {
    if (q.url === '/ok') { r.end('hello-bridge'); return; }
    if (q.url === '/big') { r.end('x'.repeat(20000)); return; }
    if (q.url === '/echo') { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => r.end(q.method + '|' + (q.headers['content-type'] || '') + '|' + b)); return; }
    r.statusCode = 404; r.end('no');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const fw = spawn('node', [new URL('./android_platform/fake_wrapper.js', import.meta.url).pathname, d]);
  try {
    await readyOnStdout(fw);
    const out = await new Promise((res) => {
      const p = spawn(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d, TEST_PORT: String(srv.address().port) } });
      let o = ''; p.stdout.on('data', (x) => { o += x; }); p.on('close', () => res(o));
    });
    assert.match(out, /http ok hello-bridge/);
    assert.match(out, /missing ERR .*android::status.*HTTP 404/);
    assert.match(out, /post ok POST\|text\/plain;charset=utf-8\|line1\nline2/);
    assert.match(out, /big len 20000/);
    assert.match(out, /tone ok/);
    assert.match(out, /tone0 ERR .*android::bad_arg/);
    assert.match(out, /accel 120 9780 310/);
    assert.match(out, /kbd hi there done=true/);
  } finally { fw.kill(); srv.close(); }
});
