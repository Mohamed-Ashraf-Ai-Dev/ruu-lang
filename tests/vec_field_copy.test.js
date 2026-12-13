// Reading an owning field of a borrowed struct gives a COPY, and the struct keeps its own value.
// The check that matters cannot be a length comparison: a copy and an alias report the same length
// until something mutates, which is exactly how this was read wrong the first time. So the fixture
// pushes through the copy after the binding and asserts the field did not grow, then reads the
// field again after the call returned and asserts the caller still has its own pairs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { skipWithoutZig } from './helpers/toolchain.js';
const NO_ZIG = skipWithoutZig();

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

const SRC = `struct P { a: [float64; 8], b: [float64; 8] }
struct W { pairs: Vec<P>, n: int64 }
fn steal(w: &mut W) {
  var v: Vec<P> = w.pairs;
  v.push(P { a: [9.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], b: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] });
  print("v={v.len()} field={w.pairs.len()}");
}
fn main() {
  var w = W { pairs: Vec::new(), n: 0 };
  w.pairs.push(P { a: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], b: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] });
  w.pairs.push(P { a: [2.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], b: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] });
  steal(&mut w);
  print("after={w.pairs.len()}");
}
`;

function build() {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-vec-field-copy-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, SRC);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  return { dir, status: r.status, stderr: r.stderr ?? '' };
}

test('a field read through a borrow is a copy: the copy grows, the field does not', { skip: NO_ZIG }, () => {
  const r = build();
  assert.equal(r.status, 0, r.stderr);
  const run = spawnSync(join(r.dir, 'out', 'program'), [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'v=3 field=2\nafter=2');
});
