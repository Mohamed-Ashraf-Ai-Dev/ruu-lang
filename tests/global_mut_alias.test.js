// A module var passed as `&mut g` and a write to `g` inside the callee are the same object reached
// through two paths. E0703 already refuses every other way to borrow a module var - it cannot be
// stored in a reference, a reference to it cannot escape, and the call must be to a named leaf
// function with no closures and no indirect calls - so the only shape that survived was this one:
// a named leaf function that writes the very global it is handed. It compiled and it silently
// changed `g` through the parameter.
//
// The refusal has to name the write and where it is, because the line that fails is the call, and
// nothing on that line says which statement in the callee is the problem.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function check(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-global-alias-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'check', file], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const W = 'struct W { n: int64 }\nvar g: W = W { n: 0 };\n';

test('a named leaf callee that writes the module var it is handed is refused, and the write is named', () => {
  const r = check(`${W}fn bump(w: &mut W) { g.n = 7; w.n = w.n + 1; }\nfn main() {\n  bump(&mut g);\n  print("{g.n}");\n}\n`);
  assert.notEqual(r.status, 0, 'must be refused');
  assert.match(r.out, /error\[E0702\]: cannot pass module var 'g' mutably to 'bump'/);
  // The callee's write, with its own position, not just the call site.
  assert.match(r.out, /which writes 'g' at 3:\d+/);
  // And the error is reported on the call, which is the line a reader has to change.
  assert.match(r.out, /main\.ruu:5:7:/);
});

test('the same callee is fine when the argument is a local, because then nothing aliases the module var', () => {
  const r = check(`${W}fn bump(w: &mut W) { g.n = 7; w.n = w.n + 1; }\nfn main() {\n  var w: W = W { n: 1 };\n  bump(&mut w);\n  print("{w.n}");\n}\n`);
  assert.equal(r.status, 0, r.out);
});

test('a write reached through a named call is refused too, because the callee summary covers its callees', () => {
  const r = check(`${W}fn h() { g.n = 1; }\nfn f(w: &mut W) { h(); w.n = w.n + 1; }\nfn main() { f(&mut g); }\n`);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /error\[E0703\]: a global borrow requires a non-escaping leaf function/);
});

test('a named function that calls a closure writing a global is refused, because its summary degrades to everything', () => {
  const r = check(`${W}fn f(w: &mut W) {\n  let c = || { g.n = 1; };\n  c();\n  w.n = w.n + 1;\n}\nfn main() { f(&mut g); }\n`);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /error\[E0703\]: a global borrow requires a non-escaping leaf function/);
});

test('a callee that is not a name is refused, because there is no summary to read', () => {
  const r = check(`${W}fn bump(w: &mut W) { w.n = w.n + 1; }\nfn main() {\n  let b = bump;\n  b(&mut g);\n}\n`);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /error\[E0703\]: a global borrow requires a non-escaping leaf function/);
});

test('tripwire: the aliasing-field path, a struct field holding a reference to a module var, stays E0703', () => {
  const r = check(`${W}struct H { p: &mut W }\nvar h: H = H { p: &mut g };\nfn main() { print("{h.p.n}"); }\n`);
  assert.notEqual(r.status, 0);
  assert.match(r.out, /error\[E0703\]: module vars cannot store references/);
});
