// The numeric summaries at the edges of the float range, on the interpreter, js, llvm and wasm.
//
//   tests/stdruu/colls_numeric.ruu  mean_float over values that overflow a plain sum but average
//                                   inside the range, mixed signs that cancel, infinite and NaN
//                                   items, ordinary data against the integer sum, and the
//                                   variance and stddev built on the mean.
//
// Each program must print ALL PASS with identical output on all four backends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-ci-numeric-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 170000, maxBuffer: 1 << 28 });
const NOISE = /\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g;
const HANG_TIMEOUT = 20000;

const PROGRAMS = ['colls_numeric'];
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
  const opts = { encoding: 'utf8', maxBuffer: 1 << 28, timeout: HANG_TIMEOUT };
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
      assert.notEqual(r.signal, 'SIGTERM', `${name} on ${b} did not finish within ${HANG_TIMEOUT} ms`);
      assert.equal(r.stderr.replace(NOISE, ''), '');
      assert.equal(r.status, 0, r.stdout);
      const out = r.stdout.trim();
      assert.equal(out, 'ALL PASS', out);
      if (!seen.has('interp')) { seen.set('interp', out); return; }
      assert.equal(out, seen.get('interp'), `output differs on ${b}`);
    });
  }
}
