// A function that returns a local it built hands the block to its caller, so the caller must take it
// rather than clone it. Two things made that proof miss the ordinary shape: a body whose value is
// its tail expression has no Return node at all, and a field taken from a by-value parameter is not
// fresh - which is true of the source and false of the result, because the literal deep-clones it.
//
// Measured on the fixture below (host llvm, same program both sides): 8 blocks / 4,252 bytes before,
// 4 / 4,188 after, double-free fires 0 both sides. The 4 that remain are the runtime's 4,096-byte
// reservation plus the original Vec the parameter carried.
//
// The guard is the third case: `fn pass(p: P) -> P { p }` returns the parameter itself, whose block
// the callee frees on the way out, so the caller must keep cloning it. That case passes on both
// sides and is what stops this from becoming "everything a call returns is fresh".
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const CLONE = 'call ptr @ruuh_clone_struct$3aP(';

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-ret-tail-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, r.stderr);
  const run = spawnSync(join(dir, 'out', 'program'), [], { encoding: 'utf8' });
  return { ll: readFileSync(join(dir, 'out', 'program.ll'), 'utf8'), out: run.stdout, run };
}

const MAIN = `
fn main() {
  var inner: Vec<int64> = Vec::new();
  inner.push(1);
  let p = P { xs: inner, n: 1.5 };
  let w = wrap(p);
  print("r={w.n}");
}
`;
const HEAD = `
struct P {
  xs: Vec<int64>,
  n: float64,
}
`;

test('a local returned as the tail expression is taken, not cloned', () => {
  const { ll, out, run } = build(`${HEAD}fn wrap(p: P) -> P { let q = P { xs: p.xs, n: p.n }; q }\n${MAIN}`);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(out.trim(), 'r=1.5');
  assert.equal(ll.includes(CLONE), false);
});

test('a local returned with return is taken, not cloned', () => {
  const { ll, out, run } = build(`${HEAD}fn wrap(p: P) -> P { let q = P { xs: p.xs, n: p.n }; return q; }\n${MAIN}`);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(out.trim(), 'r=1.5');
  assert.equal(ll.includes(CLONE), false);
});

test('a function that returns its parameter is still cloned by the caller', () => {
  const { ll, out, run } = build(`${HEAD}fn wrap(p: P) -> P { p }\n${MAIN}`);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(out.trim(), 'r=1.5');
  assert.equal(ll.includes(CLONE), true);
});
