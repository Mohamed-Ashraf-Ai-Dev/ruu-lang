// The pure-Ruu stdlib modules colls, iter and fmath (compiler/stdruu/): the extended
// algorithms and iterators must give byte-identical answers on the interpreter, the js
// backend, the llvm backend and the wasm backend. heap_queue is the priority queue in
// pure Ruu (O(log n) push and pop, stable ties, O(n log k) top_k). fmath_pure pins the exact bits of the
// transcendentals, which are the one place where a host libm would have made the four
// backends disagree. llvm and wasm are skipped when zig is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-stdruu-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 110000 });
const nativeOk = getBackend('llvm').available().ok;

const SLOW_PROGRAMS = ['case_sweep_full']; // RUU_STD_SLOW=1: minutes of interp, on demand
const PROGRAMS = ['colls_ext', 'colls_map_update', 'jsonq_access', 'iter_ext', 'fmath_ext', 'fmath_pure', 'heap_queue', 'calendar_dates', 'csv_records', 'http_parse', 'os_io', 'unicode_graphemes', 'option_return', 'binary_bytes', 'nfc_forms', 'casefold_forms', 'case_sweep', 'grapheme_versions', 'string_ws', 'string_edit', 'files_tree'];
// Programs that need a filesystem used to skip the wasm backend here, because it had none. It has
// one now, confined to a sandbox root, so files_tree runs there too and the skip is gone rather
// than relaxed: a program that reads and writes files under its root is exactly what the sandbox
// was built to allow.

function build(name, backend) {
  const out = join(dir, `${name}-${backend}`);
  const b = ruu('build', `tests/stdruu/${name}.ruu`, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  return out;
}
const runners = {
  interp: (name) => ruu('run', `tests/stdruu/${name}.ruu`),
  js: (name) => spawnSync(process.execPath, [join(build(name, 'js'), 'program.mjs')], { encoding: 'utf8' }),
  llvm: (name) => spawnSync(join(build(name, 'llvm'), 'program'), { encoding: 'utf8' }),
  wasm: (name) => spawnSync(process.execPath, [join(build(name, 'wasm'), 'program.mjs')], { encoding: 'utf8' }),
};

// Cross-backend output identity: the same fixture on all four backends must print the same bytes,
// not merely pass its own assertions on each. A per-backend assertion says each backend ran; this
// says they agreed, which is a different fact.
test('stdruu string_ws_agree prints identical output on every backend', () => {
  const outs = {};
  for (const [b, run] of Object.entries(runners)) {
    if ((b === 'llvm' || b === 'wasm') && !nativeOk) continue;
    const r = run('string_ws_agree');
    assert.equal(r.status, 0, `${b}: ${r.stdout}${r.stderr}`);
    outs[b] = r.stdout;
  }
  const names = Object.keys(outs);
  for (const b of names) assert.equal(outs[b], outs[names[0]], `${b} prints different output than ${names[0]}`);
});

// The full-range sweeps: minutes of interpreter time, so they run on demand or on a schedule
// rather than on every push (RUU_STD_SLOW=1 node --test tests/stdruu_ext.test.js).
for (const name of SLOW_PROGRAMS) {
  for (const [b, run] of Object.entries(runners)) {
    const skip = !process.env.RUU_STD_SLOW ? 'on demand: set RUU_STD_SLOW=1'
      : (b === 'llvm' || b === 'wasm') && !nativeOk ? 'no zig' : false;
    test(`stdruu ${name} on ${b}`, { skip }, () => {
      const r = run(name);
      assert.equal(r.stderr.replace(/\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g, ''), '');
      assert.equal(r.status, 0, r.stdout);
      assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
    });
  }
}

for (const name of PROGRAMS) {
  for (const [b, run] of Object.entries(runners)) {
    const skip = (b === 'llvm' || b === 'wasm') && !nativeOk ? 'no zig' : false;
    test(`stdruu ${name} on ${b}`, { skip }, () => {
      const r = run(name);
      assert.equal(r.stderr.replace(/\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g, ''), '');
      assert.equal(r.status, 0, r.stdout);
      assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
    });
  }
}
