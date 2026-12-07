// colls and iter: boundary pass, hang cases and invariants, on the interpreter, js, llvm and wasm.
//
//   tests/stdruu/colls_iter_bounds.ruu  every new function at its edges (empty, single item,
//                                       index at and past the end, duplicate keys, NaN and the
//                                       infinities, chunk size 0 and 1, a window wider than the
//                                       stream, a cycle of an empty stream).
//   tests/stdruu/colls_iter_hang.ruu    the cases where a wrong implementation loops for ever.
//                                       Run with a short timeout; a child that had to be killed
//                                       fails the test instead of hanging the suite.
//   tests/stdruu/iter_props.ruu         invariants for the iterator module: a stream and its
//                                       collected Vec agree, take/skip match take/drop, chunks
//                                       rebuild through flat_map, enumerate positions, zip pairs,
//                                       step_by picks every k-th, and the while/scan adapters
//                                       compose as their names say.
//   tests/stdruu/colls_props.ruu        invariants for the older colls functions: sort stability,
//                                       dedup order, rotate and split round trips, take and drop,
//                                       windows, binary search over sorted data, the numeric
//                                       summaries.
//   tests/stdruu/colls_iter_props.ruu   invariants over 64 pseudo-random values: slice then
//                                       concat rebuilds, sort then search finds everything,
//                                       the last running total is the sum, reverse twice is the
//                                       identity, chunk pieces rebuild, the merge is sorted,
//                                       percentile is monotonic, take_last is stable.
//
// Each program must print ALL PASS with identical output on all four backends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-ci-bounds-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 170000, maxBuffer: 1 << 28 });
const NOISE = /\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g;
// Two budgets, because one number was doing two jobs. Measured on a 1-core box, the slowest
// legitimate program here finishes in 10.5 s; a runner twice as slow takes 21 s, and the old
// single 20 s wall clock therefore failed on machine speed while claiming to catch a hang - a
// real hang never returns at all, so any finite budget catches it. The hang program keeps the
// short budget; the correctness programs get one with 1.9x headroom over the slowest measured
// runner (11x over the 10.5 s measured here), which still bounds the suite instead of hanging it.
const HANG_TIMEOUT = 20000;
const PROGRAM_TIMEOUT = 40000;

const PROGRAMS = ['colls_iter_bounds', 'colls_iter_hang', 'colls_iter_props', 'colls_props', 'iter_props'];
const BACKENDS = ['interp', 'js', 'llvm', 'wasm'];

function build(name, backend) {
  const out = join(dir, `${name}-${backend}`);
  const b = ruu('build', `tests/stdruu/${name}.ruu`, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  return out;
}

// Every run gets an explicit timeout. A child killed by it comes back with signal SIGTERM and a
// null status; that is a hang, so it fails here rather than never finishing.
function run(name, backend) {
  const budget = name === 'colls_iter_hang' ? HANG_TIMEOUT : PROGRAM_TIMEOUT;
  const opts = { encoding: 'utf8', maxBuffer: 1 << 28, timeout: budget };
  if (backend === 'interp') return spawnSync(process.execPath, ['bin/ruu.js', 'run', `tests/stdruu/${name}.ruu`], opts);
  if (backend === 'js') return spawnSync(process.execPath, [join(build(name, 'js'), 'program.mjs')], opts);
  if (backend === 'llvm') return spawnSync(join(build(name, 'llvm'), 'program'), opts);
  return spawnSync(process.execPath, ['--no-warnings', join(build(name, 'wasm'), 'program.mjs')], opts);
}

for (const name of PROGRAMS) {
  const seen = new Map();
  for (const b of BACKENDS) {
    test(`${name} on ${b}`, () => {
      const r = run(name, b);
      assert.notEqual(r.signal, 'SIGTERM', `${name} on ${b} did not finish within ${name === 'colls_iter_hang' ? HANG_TIMEOUT : PROGRAM_TIMEOUT} ms`);
      assert.equal(r.stderr.replace(NOISE, ''), '');
      assert.equal(r.status, 0, r.stdout);
      const out = r.stdout.trim();
      assert.equal(out, 'ALL PASS', out);
      if (!seen.has('interp')) { seen.set('interp', out); return; }
      assert.equal(out, seen.get('interp'), `output differs on ${b}`);
    });
  }
}
