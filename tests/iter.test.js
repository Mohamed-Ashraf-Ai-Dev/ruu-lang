// iter::Iter<T>: lazy iterators written in Ruu, `for x in <Iter>`, and core::unwrap. Each program
// in examples/iter must print the same text on the interpreter, js, llvm and wasm; llvm and wasm
// are skipped when zig is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-iter-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 110000 });
const nativeOk = getBackend('llvm').available().ok;

function build(name, backend) {
  const out = join(dir, `${name}-${backend}`);
  const b = ruu('build', `examples/iter/${name}.ruu`, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  return out;
}
const runners = {
  interp: (name) => ruu('run', `examples/iter/${name}.ruu`),
  js: (name) => spawnSync(process.execPath, [join(build(name, 'js'), 'program.mjs')], { encoding: 'utf8' }),
  llvm: (name) => spawnSync(join(build(name, 'llvm'), 'program'), { encoding: 'utf8' }),
  wasm: (name) => spawnSync(process.execPath, ['--no-warnings', join(build(name, 'wasm'), 'program.mjs')], { encoding: 'utf8' }),
};

const EXPECT = {
  pipeline: '120\n5 105\n7\ntrue false\n14\n36\n318\n5 24\n4\n',
  for_in: '27\n0:7\n2:9\n33\n',
  sources: '12 3\nABC\n5\n',
  for_shadow: '10\n30\n60\n',
  extras: '6\n[0, 3, 6, 9]\n[0]\n4 -1\n9 -1\n7 -1\n120\n3 8 -1\n3.75\n',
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

// A none under core::unwrap is the same trap everywhere, at the same place, exit 1.
for (const [b, run] of Object.entries(runners)) {
  const skip = (b === 'llvm' || b === 'wasm') && !nativeOk ? 'no zig' : false;
  test(`core::unwrap on none traps on ${b}`, { skip }, () => {
    const r = run('unwrap');
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '8\n');
    assert.match(r.stderr, /unwrap\.ruu:9:23: runtime error \[unwrap\] core::unwrap on none/);
  });
}

test('core::unwrap needs an optional', () => {
  const r = ruu('check', 'examples/iter/bad_unwrap.ruu');
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /E0500.*core::unwrap needs an optional value, found int64/);
});

test('a program with its own iter.ruu is not shadowed by the bundled one', () => {
  const r = ruu('run', 'examples/iter/own_module/main.ruu');
  assert.equal(r.stdout, 'mine\n');
});

test('js: a let that shadows its own name in an inner scope reads the outer value', () => {
  const out = join(dir, 'shadow-js');
  const b = ruu('build', 'examples/iter/for_shadow.ruu', `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.stdout, '10\n30\n60\n');
});
