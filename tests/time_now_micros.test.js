// time::now_micros: a monotonic microsecond clock, and the four backends it has to hold on.
//
// The parity fixture prints only booleans, so every backend must produce the same bytes. The cost
// fixture is run separately because its number is per backend and per machine: the assertion is
// that the native backends meet the stated bound, and that the JavaScript ones are RECORDED as
// missing it rather than quietly exempted. An instrument that costs more than the work it wraps is
// not an instrument, and which backends that applies to is a fact worth pinning.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-now-micros-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 300000 });
const zig = !!llvmInternals.findZig();
const parity = 'tests/fixtures/time_now_micros.ruu';
const cost = 'tests/fixtures/time_now_micros_cost.ruu';

const interp = run(['bin/ruu.js', 'run', parity]);
test('interpreter: the clock invariants hold', () => {
  assert.equal(interp.status, 0, interp.stderr);
  const out = interp.stdout;
  for (const line of ['nonzero true', 'monotonic true', 'advanced true', 'delta_positive true']) {
    assert.ok(out.includes(line), `missing "${line}" in:\n${out}`);
  }
});

const runOn = (backend, file) => {
  const out = join(dir, `${backend}-${file.split('/').pop()}`);
  const b = run(['bin/ruu.js', 'build', file, `--backend=${backend}`, `--out=${out}`]);
  assert.equal(b.status, 0, b.stderr);
  return backend === 'llvm' ? spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 300000 }) : run([join(out, 'program.mjs')]);
};

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`${backend}: same booleans as the interpreter`, { skip: backend !== 'js' && !zig && 'Zig unavailable' }, () => {
    const r = runOn(backend, parity);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, interp.stdout, `${backend} disagrees with the interpreter:\n${r.stdout}\n---\n${interp.stdout}`);
  });
}

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`${backend}: the clock pair's cost against the work it wraps`, { skip: backend !== 'js' && !zig && 'Zig unavailable' }, () => {
    const r = runOn(backend, cost);
    assert.equal(r.status, 0, r.stderr);
    const pct = Number((/clock_pair_overhead_pct (-?\d+)/.exec(r.stdout) || [])[1]);
    assert.ok(Number.isFinite(pct), `no overhead figure printed:\n${r.stdout}`);
    if (backend === 'js') {
      // Pinned, not excused: the JavaScript backends call into the host per read, so a pair per
      // iteration costs more than the iteration. That makes them unusable for a per-call
      // instrument, and this assertion records it so a change to it is visible.
      assert.ok(pct > 100, `js now reports ${pct} percent; if the JavaScript cost dropped under the bound, say so here rather than leaving a stale comment`);
    } else {
      assert.ok(pct <= 100, `${backend} reports ${pct} percent, over the stated bound, so it cannot carry a per-call instrument`);
    }
  });
}
