// text:: and vecs:: (bundled Ruu modules). Each program in examples/lib must print the same text on the interpreter, js, llvm and wasm; llvm and wasm
// are skipped when zig is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-textvecs-'));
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
  text_vecs: 'bar - -\u00e9\nfoo - \nk|v=w\ntrue true\nk=v|w\ntrue false h\u00e9 hi\n[a, bb, ccc, d]\n1, -2, 3\n[3, -2, 1] 2\ntrue false 2 2\n[[1, -2], [3]] []\n5.5 -1.0 4.0\n',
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
