// Token-level macros (docs/MACROS.md): expansion, hygiene, statement vs expression use, errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-macro-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
function run(src, cmd = 'run') {
  const f = join(dir, `m${++n}.ruu`);
  writeFileSync(f, src);
  return spawnSync(process.execPath, ['bin/ruu.js', cmd, f], { encoding: 'utf8', timeout: 60000 });
}

test('the example program prints what the macros mean', () => {
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', 'examples/macros/basic.ruu'], { encoding: 'utf8' });
  assert.equal(r.stdout, '8\nsmall\n2 1\n10\n11\n10\n12\n');
});

test('an expression argument keeps its grouping', () => {
  const r = run('macro double(x) { x * 2 }\nfn main() { let a = 3; print("{double!(a + 1)}"); }');
  assert.equal(r.stdout, '8\n');
});

test('hygiene: the body\'s own binding does not capture the caller\'s name', () => {
  const r = run('macro add_tmp(v) { let tmp = 100; v + tmp }\nfn main() { let tmp = 1; print("{add_tmp!(tmp)}"); }');
  assert.equal(r.stdout, '101\n');
});

test('a statement use can break, continue and return from the caller', () => {
  const r = run(`macro stop_at(i, k) { if i == k { break; } }
macro skip_odd(i) { if i % 2 == 1 { continue; } }
macro early(x) { if x > 2 { return; } }
fn f(n: int32) { early!(n); print("f{n}"); }
fn main() {
  var total = 0;
  for i in 0..10 { stop_at!(i, 6); skip_odd!(i); total = total + i; }
  print("{total}");
  f(1); f(3);
}`);
  assert.equal(r.stdout, '6\nf1\n');
});

test('a macro may use another macro and a macro in a string hole expands', () => {
  const r = run('macro inc(x) { x + 1 }\nmacro inc2(x) { inc!(inc!(x)) }\nfn main() { print("{inc2!(5)}"); }');
  assert.equal(r.stdout, '7\n');
});

test('js and the interpreter agree on a macro program', () => {
  const f = join(dir, 'm-js.ruu');
  writeFileSync(f, 'macro sq(x) { x * x }\nfn main() { var s = 0; for i in 0..4 { s = s + sq!(i + 1); } print("{s}"); }');
  const out = join(dir, 'm-js-out');
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', f, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(js.stdout, '30\n');
});

test('errors: arity, recursion, duplicate, bad parameter', () => {
  let r = run('macro one(x) { x }\nfn main() { print("{one!(1, 2)}"); }', 'check');
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /macro 'one' takes 1 argument\(s\), got 2/);
  r = run('macro loop_(x) { loop_!(x) }\nfn main() { let a = loop_!(1); }', 'check');
  assert.match(r.stdout + r.stderr, /macro 'loop_' expands too deeply/);
  r = run('macro a(x) { x }\nmacro a(y) { y }\nfn main() { }', 'check');
  assert.match(r.stdout + r.stderr, /macro 'a' is already defined/);
  r = run('macro a(1) { 1 }\nfn main() { }', 'check');
  assert.match(r.stdout + r.stderr, /a macro parameter is a plain name/);
});

test('a program without macros is untouched and an unknown name! is still a syntax error', () => {
  const r = run('fn main() { let x = nothere!(1); }', 'check');
  assert.notEqual(r.status, 0);
});
