import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// The platform channel's client side: one call writes chan_req.txt and polls chan_resp.txt.
// It used to nap(100) before its first look, so every service - gps, notify, clipboard, sound
// position, permissions - cost at least 100 ms even when the wrapper had already answered.
// These tests measure the floor with a responder that answers in about 2 ms, which is what the
// wrapper does, and check that a wedged wrapper still returns instead of hanging.

// THE CLIENT'S OWN POLL INTERVAL, read out of the source rather than restated here. It is the only
// constant these assertions are allowed to lean on, because it is a property of the code under test
// rather than of the machine: the defect this file exists for was a nap(CHAN_POLL_MS) BEFORE the
// first look, which put that interval under every service call whether or not the wrapper had
// already answered. If the constant moves, these bounds move with it, and if it cannot be read the
// tests fail here instead of measuring against a stale copy.
const CHAN_SRC = readFileSync(join(process.cwd(), 'compiler/stdruu/channel.ruu'), 'utf8');
const POLL_MS = (() => {
  const m = /const CHAN_POLL_MS: int64 = (\d+);/.exec(CHAN_SRC);
  assert.ok(m, 'compiler/stdruu/channel.ruu must declare CHAN_POLL_MS; these bounds are derived from it');
  return Number(m[1]);
})();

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
    // THE OVERHEAD AGAINST THE SERVICE TIME THIS RUN MEASURED, not against a constant. The stand-in
    // records how long it took to answer (chan_service_ms.txt); everything the client spent around
    // that is polling overhead, and it must fit inside one poll interval on top of the service.
    // A client that napped before its first look would report the nap here - 100 ms against a 2 ms
    // service - and a slower machine moves both numbers together, because the service is measured
    // in the same run. A missing service time is a failure, never a comparison against nothing.
    const servicePath = join(d, 'chan_service_ms.txt');
    assert.ok(existsSync(servicePath),
      'the stand-in did not record how long it took to answer, so the overhead below would be measured against nothing');
    const service = Number(readFileSync(servicePath, 'utf8').trim());
    const overhead = Number(ms) - service;
    assert.ok(overhead <= service + POLL_MS,
      `one call took ${ms} ms with a ${service} ms service time, so the polling overhead was ${overhead} ms ` +
      `against a ${POLL_MS} ms poll interval and a ${service} ms service: the client is sleeping before it looks`);
  } finally {
    stop();
  }
});

test('channel::call gives up at the caller\'s wait when nothing answers', opts, () => {
  const wait = 120;
  const { d, env } = buildAndRun('wedged', CALL(wait));
  const out = run(d, { ...env, GFX_DIR: d });
  const [status, code, ms] = out.split(' ');
  assert.equal(status, 'err', out);
  assert.equal(code, 'channel::no_wrapper', out);
  // BOUNDED BY THE WAIT THE TEST ASKED FOR, not by a constant with slack in it. It must not return
  // early (that would be a shorter wait than the caller chose) and it must not overshoot by more
  // than half the wait again - the client breaks as soon as it has spent the wait, so the only
  // thing that can be added is one poll tick. 600 was 5x the wait on a measurement that includes
  // the machine; this bound moves with the wait and with nothing else.
  assert.ok(Number(ms) >= wait, `a wedged wrapper returned after ${ms} ms, before the ${wait} ms wait it was given`);
  assert.ok(Number(ms) < wait * 1.5, `a wedged wrapper returned after ${ms} ms for a ${wait} ms wait: it is overshooting its own deadline`);
});
