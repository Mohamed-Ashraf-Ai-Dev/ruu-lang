// fmath:: and colls:: (bundled Ruu modules). Each program in examples/lib must print the same text on the interpreter, js, llvm and wasm; llvm and wasm
// are skipped when zig is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fmath-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 110000 });
const nativeOk = getBackend('llvm').available().ok;

function build(name, backend) {
  const out = join(dir, `${name}-${backend}`);
  const b = ruu('build', `examples/lib/${name}.ruu`, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  return out;
}
const runners = {
  interp: (name) => ruu('run', `examples/lib/${name}.ruu`),
  js: (name) => spawnSync(process.execPath, [join(build(name, 'js'), 'program.mjs')], { encoding: 'utf8' }),
  llvm: (name) => spawnSync(join(build(name, 'llvm'), 'program'), { encoding: 'utf8' }),
  wasm: (name) => spawnSync(process.execPath, ['--no-warnings', join(build(name, 'wasm'), 'program.mjs')], { encoding: 'utf8' }),
};

const EXPECT = {
  fmath_colls: '2.0 -3.0 -2.0 0.0 -1.0\n3.0 -2.0 3.0 0.0 -Infinity\n2.0 -2.0 -Infinity 0.0\n3.0 -3.0 2.0 -3.0 0.0 -Infinity\n0.75 -0.75 0.0\nInfinity -Infinity NaN Infinity NaN NaN\n1e+300 -1e+300 4503599627370497.0 4503599627370497.0\ntrue false false true false false false true\n3.0 0.0 1.5 NaN NaN NaN\nZed \u00e9 - -\n2.5 -1.0\n',
};

for (const [name, want] of Object.entries(EXPECT)) {
  for (const [b, run] of Object.entries(runners)) {
    const skip = (b === 'llvm' || b === 'wasm') && !nativeOk ? 'no zig' : false;
    test(`${name} on ${b}`, { skip }, () => {
      const r = run(name);
      assert.equal(r.stderr.replace(/\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g, ''), '');
      assert.equal(r.stdout, want);
    });
  }
}
