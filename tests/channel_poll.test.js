import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// The platform channel's client side: one call writes chan_req.txt and polls chan_resp.txt.
// It used to nap(100) before its first look, so every service - gps, notify, clipboard, sound
// position, permissions - cost at least 100 ms even when the wrapper had already answered.
// These tests measure the floor with a responder that answers in about 2 ms, which is what the
// wrapper does, and check that a wedged wrapper still returns instead of hanging.

const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-chanpoll-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const CALL = (wait) => `import channel;

fn main() {
  let t0 = time::now_millis();
  match channel::call("ping", "bench", ${wait}) {
    Ok(t) => { print("ok " + t + " " + to_string(time::now_millis() - t0)); }
    Err(e) => { print("err " + e.code + " " + to_string(time::now_millis() - t0)); }
  }
}
`;

function buildAndRun(name, source) {
  const d = join(dir, name);
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), source);
  const env = { ...process.env, NODE_NO_WARNINGS: '1' };
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', 'p.ruu',
    '--backend=llvm', '--cap=env', '--fs-open', '--out=out'], { encoding: 'utf8', env, cwd: d });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  return { d, env };
}

function run(dirOfProgram, env) {
  const r = spawnSync(join(dirOfProgram, 'out/program'), [], { encoding: 'utf8', env, cwd: dirOfProgram });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

// The responder runs as its own process: the test blocks its event loop while the program runs.
function startResponder(dir, delayMs = 2, lifetimeMs = 10000) {
  const p = spawn(process.execPath, [join(process.cwd(), 'tests/fixtures/chan_responder.mjs'), dir, String(lifetimeMs), String(delayMs)], { stdio: 'ignore' });
  const ready = join(dir, 'chan_ready.txt');
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + 5000;
  while (!existsSync(ready) && Date.now() < deadline) Atomics.wait(sleep, 0, 0, 5);
  assert.ok(existsSync(ready), 'the stand-in responder did not come up');
  return () => { try { p.kill(); } catch { /* already gone */ } };
}

test('channel::call returns in single-digit milliseconds when the wrapper answers at once', opts, () => {
  const { d, env } = buildAndRun('fast', CALL(5000));
  const stop = startResponder(d, 2);
  try {
    const out = run(d, { ...env, GFX_DIR: d });
    const [status, payload, ms] = out.split(' ');
    assert.equal(status, 'ok', out);
    assert.equal(payload, '1', out);
    // The old floor was 100 ms. A fast answer must not cost a sleep: allow the poll interval
    // plus scheduling slack, and stay far below the floor this test exists to prevent.
    assert.ok(Number(ms) < 30, `one call took ${ms} ms with a 2 ms responder`);
  } finally {
    stop();
  }
});

test('channel::call gives up at the caller\'s wait when nothing answers', opts, () => {
  const { d, env } = buildAndRun('wedged', CALL(120));
  const out = run(d, { ...env, GFX_DIR: d });
  const [status, code, ms] = out.split(' ');
  assert.equal(status, 'err', out);
  assert.equal(code, 'channel::no_wrapper', out);
  // Bounded: it returns after the wait, not after the wait plus a poll interval that overshoots.
  assert.ok(Number(ms) >= 100 && Number(ms) < 600, `a wedged wrapper returned after ${ms} ms`);
});
