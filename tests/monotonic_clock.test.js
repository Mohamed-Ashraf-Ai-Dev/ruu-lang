// time::now_monotonic_millis is the clock a duration measurement needs: it never goes backwards.
// The epoch is unspecified, so only differences between two readings mean anything. Each backend
// is checked for the property that matters - 1000 reads in a row never decrease - and that two
// readings bracket a sleep.
//
// The bracket is asserted on wasm too, and it is the check that found the wasm sleep defect: a
// wasm build returned from os::sleep at once, so the clock - which was fine - showed no time
// passing and every duration measured around a sleep came out zero. The sleep is 5 ms and the
// delta must be at least 4, so a build that stops sleeping again fails here instead of quietly
// reporting a duration of zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-mono-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const SRC = `fn main() {
  var i = 0;
  var ok = true;
  var prev: uint64 = time::now_monotonic_millis();
  while i < 1000 {
    let n: uint64 = time::now_monotonic_millis();
    if n < prev { ok = false; }
    prev = n;
    i += 1;
  }
  print("forward " + to_string(ok));
  let a: uint64 = time::now_monotonic_millis();
  os::sleep(5);
  let b: uint64 = time::now_monotonic_millis();
  print("bracket " + to_string(b > a));
  print("delta " + to_string(b - a));
}`;
const file = join(dir, 'mono.ruu');
writeFileSync(file, SRC);

test('interpreter: the monotonic clock never decreases and a sleep advances it', () => {
  const r = spawnSync(process.execPath, [RUU, 'run', file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^forward true\nbracket true\n/);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`${backend}: the monotonic clock never decreases`, () => {
    const a = getBackend(backend).available();
    if (!a.ok) return;
    const out = join(dir, backend);
    const b = spawnSync(process.execPath, [RUU, 'build', file, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    const r = backend === 'js' || backend === 'wasm'
      ? spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' })
      : spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^forward true/, '1000 reads in a row never went backwards');
    assert.match(r.stdout, /bracket true/, 'two reads bracket a sleep');
    const delta = /delta (\d+)/.exec(r.stdout);
    assert.ok(delta, 'the program printed the measured delta');
    assert.ok(Number(delta[1]) >= 4, `a 5 ms sleep advanced the clock by ${delta[1]} ms`);
  });
}
