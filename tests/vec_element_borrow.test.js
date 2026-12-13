// A bound element of a Vec of owned-field structs borrows the element block instead of copying it,
// so the element walk can free the element and its fields exactly once. The element blocks are
// separately allocated, so the pointer survives the buffer reallocating.
//
// The point of this file is that the borrow is invisible: every program here must print what it
// printed before the change, and the ones that would see a difference must keep the copy. A test
// that only counted leaked blocks would not see a program changing its answer, so these assert the
// answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-elem-borrow-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, r.stderr);
  const run = spawnSync(join(dir, 'out', 'program'), [], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return { ll: readFileSync(join(dir, 'out', 'program.ll'), 'utf8'), out: run.stdout.trim() };
}

const HEAD = [
  'struct P {',
  '  xs: Vec<int64>,',
  '  n: float64,',
  '}',
  'fn main() {',
  '  var v: Vec<P> = Vec::new();',
  '  var i: uint64 = 0;',
  '  while i < 3 {',
  '    var inner: Vec<int64> = Vec::new();',
  '    inner.push(1);',
  '    v.push(P { xs: inner, n: 1.5 });',
  '    i = i + 1;',
  '  }',
];

const prog = (body) => [...HEAD, body, '}'].join('\n');

// WHAT THE ZERO STANDS FOR: every doesNotMatch in this file asserts that the element free is
// ABSENT because the Vec, or the element, is borrowed or aliased - the value is not this block's to
// free. It is a proxy for that ownership claim, not a statement about the instruction: if the borrow
// rule moves, re-express the claim here instead of deleting the assertion.
test('reading an owned field through a bound element gets the field walk', () => {
  const { ll } = build(prog('  let b = v[0];\n  print("x={b.xs.len()}");'));
  assert.match(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
});

test('a write through the binding leaves the vector as it was', () => {
  const { ll, out } = build(prog('  var b = v[0];\n  b.n = 5.0;\n  print("b={b.n} v0={v[0].n}");'));
  assert.equal(out, 'b=5.0 v0=1.5');
  assert.doesNotMatch(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
});

test('the address of the binding keeps the copy', () => {
  const { ll, out } = build(prog('  let b = v[0];\n  let r = &b;\n  print("v0={v[0].n}");'));
  assert.equal(out, 'v0=1.5');
  assert.doesNotMatch(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
});

test('popping the vector while an element is bound reads the element it took', () => {
  const { ll, out } = build(prog('  let b = v[0];\n  let popped = v.pop();\n  print("b={b.n} len={v.len()}");'));
  assert.equal(out, 'b=1.5 len=2');
  assert.doesNotMatch(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
});

test('clearing the vector while an element is bound reads the element it took', () => {
  const { ll, out } = build(prog('  let b = v[0];\n  v.clear();\n  print("b={b.n} len={v.len()}");'));
  assert.equal(out, 'b=1.5 len=0');
  assert.doesNotMatch(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
});

test('passing the binding to a call keeps the copy', () => {
  const { ll, out } = build([
    ...HEAD.slice(0, 4),
    'fn take(p: P) -> float64 { p.n }',
    ...HEAD.slice(4),
    '  let b = v[0];',
    '  print("t={take(b)}");',
    '}',
  ].join('\n'));
  assert.equal(out, 't=1.5');
  assert.doesNotMatch(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
});
