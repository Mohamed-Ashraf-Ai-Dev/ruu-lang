// Trait objects: `dyn T` is live syntax that nothing in the corpus used, which is the same condition
// that let an optional in a public signature go unchecked until a loud throw found it. These tests are
// the smallest thing that makes the feature measured rather than assumed: one program that compiles and
// runs, one that carries a `&dyn T` across a module boundary, and one refusal - a `&dyn T` used where
// the concrete type is required - which is a real diagnostic today (E0200), not an invented one.
//
// The refusal is asserted with both types named, because "cannot use this here" without saying what was
// expected and what was found is the diagnostic a user cannot act on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function build(src, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-dyn-'));
  writeFileSync(join(dir, 'main.ruu'), src);
  for (const [name, body] of Object.entries(extra)) writeFileSync(join(dir, `${name}.ruu`), body);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, join(dir, 'main.ruu')], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  return { dir, status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function check(src, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-dyn-check-'));
  writeFileSync(join(dir, 'main.ruu'), src);
  for (const [name, body] of Object.entries(extra)) writeFileSync(join(dir, `${name}.ruu`), body);
  const r = spawnSync(process.execPath, [ruu, 'check', join(dir, 'main.ruu')], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  return { dir, status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function run(dir) {
  const r = spawnSync(join(dir, 'out', 'program'), [], { encoding: 'utf8' });
  return { status: r.status, stdout: (r.stdout ?? '').trim(), stderr: r.stderr ?? '' };
}

const SHOW = 'trait Show { fn show(&self) -> string; }\nstruct S { x: int64 }\nimpl Show for S { fn show(&self) -> string { return "s"; } }\n';

// 1. A trait object compiles and runs, and the call goes through the trait, not the concrete type.
test('a trait object compiles and runs', () => {
  const r = build(`${SHOW}fn take(d: &dyn Show) -> string {
  return d.show();
}
fn main() {
  var s = S { x: 1 };
  print(take(&s));
}
`);
  assert.equal(r.status, 0, r.out);
  const out = run(r.dir);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, 's');
});

// 2. A `&dyn T` crosses a module boundary: the trait and the function taking the trait object live in
// one module, the impl and the call in the program.
test('a trait object crosses a module boundary', () => {
  const r = build(`import m;
struct S { x: int64 }
impl m::Show for S { fn show(&self) -> string { return "s"; } }
fn main() {
  var s = S { x: 1 };
  print(m::take(&s));
}
`, { m: 'pub trait Show { fn show(&self) -> string; }\npub fn take(d: &dyn Show) -> string { return d.show(); }\n' });
  assert.equal(r.status, 0, r.out);
  const out = run(r.dir);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, 's');
});

// 3. A trait object where the concrete type is required is refused, and the diagnostic names both.
test('a trait object where a concrete type is required is refused', () => {
  const r = check(`${SHOW}fn want(s: S) -> int64 {
  return s.x;
}
fn main() {
  var s = S { x: 1 };
  let d: &dyn Show = &s;
  print("{want(d)}");
}
`);
  assert.notEqual(r.status, 0, 'the call is refused');
  assert.match(r.out, /E0200/);
  assert.match(r.out, /expected S, found &dyn Show/);
});
