// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Member privacy: a struct field or an impl method crosses a module boundary only when it is
// marked `pub`, mirroring the top-level E0404 export rule. Before this rule, the parser
// recorded `pub` on fields and accepted it on impl methods, but nothing enforced it: a
// non-pub method, associated function or field of another module's type was freely usable,
// and a struct literal could set a non-pub field. Non-pub members keep working inside their
// own module. The rule lives in the checker, so every backend rejects alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadFile, runFile } from '../compiler/interpreter/interpreter.js';
import { getBackend } from '../compiler/backend/index.js';

const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-vis-'));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) {
    const full = join(dir, name);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return { dir, entry: join(dir, 'main.ruu') };
}

const LIB = `
pub struct P { pub v: int32 }
impl P {
  pub fn make() -> Self { return Self { v: 1 }; }
  fn secret(&self) -> int32 { return 7; }
  fn build() -> Self { return Self { v: 9 }; }
  pub fn open(&self) -> int32 { return self.secret() + 1; }
}
pub struct Q { pub a: int32, b: int32 }
impl Q {
  pub fn new(a: int32, b: int32) -> Self { return Self { a, b }; }
  pub fn getb(&self) -> int32 { return self.b; }
}
`;

const errorCodes = (p) => loadFile(p.entry).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const run = (p) => {
  const out = [];
  runFile(p.entry, { out: (s) => out.push(s) });
  return out;
};

const PRIVATE_USES = [
  ['a non-pub method of another module', 'let p = lib::P::make(); print(to_string(p.secret()));', "method 'secret'"],
  ['a non-pub associated function of another module', 'let p = lib::P::build(); print(to_string(p.v));', "associated function 'build'"],
  ['a non-pub field read of another module', 'let q = lib::Q::new(1, 2); print(to_string(q.b));', "field 'b'"],
  ['a struct literal setting a non-pub field of another module', 'let q = lib::Q { a: 1, b: 2 }; print(to_string(q.a));', "field 'b'"],
];

for (const [name, body, fragment] of PRIVATE_USES) {
  test(`E0404: ${name}`, () => {
    const p = project({ 'lib.ruu': LIB, 'main.ruu': `import lib;\nfn main() {\n  ${body}\n}\n` });
    const diags = loadFile(p.entry).diagnostics.filter((d) => d.severity === 'error');
    assert.equal(diags.length, 1, JSON.stringify(diags));
    assert.equal(diags[0].code, 'E0404');
    assert.ok(diags[0].message.includes(fragment), diags[0].message);
    assert.ok(diags[0].message.includes("is not marked 'pub'"), diags[0].message);
    // The same refusal comes from `ruu build`, on every backend, because the checker runs first.
    const b = spawnSync(process.execPath, [BIN, 'build', p.entry, '--backend=js', `--out=${join(p.dir, 'out')}`], { encoding: 'utf8' });
    assert.notEqual(b.status, 0);
    assert.ok(b.stderr.includes('E0404'), b.stderr);
  });
}

test('pub members of another module keep working, non-pub members work inside their own module', () => {
  const p = project({
    'lib.ruu': LIB,
    'main.ruu': `
import lib;
fn main() {
  let p = lib::P::make();
  print(to_string(p.open()));
  let q = lib::Q::new(3, 4);
  print(to_string(q.a) + " " + to_string(q.getb()));
  let r = lib::P { v: 5 };
  print(to_string(r.v));
}
`,
  });
  assert.deepEqual(errorCodes(p), []);
  const want = ['8', '3 4', '5'];
  assert.deepEqual(run(p), want);
  // Backend parity: the js backend prints the same.
  const b = spawnSync(process.execPath, [BIN, 'build', p.entry, '--backend=js', `--out=${join(p.dir, 'outj')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(p.dir, 'outj', 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trimEnd().split('\n'), want);
});

test('pub members of another module keep working on llvm and wasm', () => {
  const p = project({
    'lib.ruu': LIB,
    'main.ruu': `
import lib;
fn main() {
  let p = lib::P::make();
  print(to_string(p.open()));
  let q = lib::Q::new(3, 4);
  print(to_string(q.a) + " " + to_string(q.getb()));
  let r = lib::P { v: 5 };
  print(to_string(r.v));
}
`,
  });
  const want = '8\n3 4\n5\n';
  for (const be of ['llvm', 'wasm']) {
    const a = getBackend(be).available();
    if (!a.ok) continue; // zig absent: the interpreter and js runs above already cover the rule
    const out = join(p.dir, `out-${be}`);
    const b = spawnSync(process.execPath, [BIN, 'build', p.entry, `--backend=${be}`, `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${be}: ${b.stderr}`);
    const r = be === 'llvm'
      ? spawnSync(join(out, 'program'), { encoding: 'utf8' })
      : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(r.stdout, want, be);
  }
});

test('member privacy holds for generic structs and generic impl methods', () => {
  const lib = `
pub struct G<T> { pub x: T, y: T }
impl<T> G<T> {
  pub fn new(x: T, y: T) -> Self { return Self { x, y }; }
  pub fn show(&self) -> T { return self.y; }
  fn hidden(&self) -> T { return self.y; }
}
`;
  // Non-pub field of a generic struct, read from another module.
  const bad = project({ 'lib.ruu': lib, 'main.ruu': 'import lib;\nfn main() {\n  let g = lib::G::new(1, 2);\n  print(to_string(g.y));\n}\n' });
  const diags = loadFile(bad.entry).diagnostics.filter((d) => d.severity === 'error');
  assert.equal(diags.length, 1, JSON.stringify(diags));
  assert.equal(diags[0].code, 'E0404');
  assert.ok(diags[0].message.includes("field 'y'"), diags[0].message);
  // Non-pub method on a generic impl, called from another module.
  const bad2 = project({ 'lib.ruu': lib, 'main.ruu': 'import lib;\nfn main() {\n  let g = lib::G::new(1, 2);\n  print(to_string(g.hidden()));\n}\n' });
  const codes2 = errorCodes(bad2);
  assert.deepEqual(codes2, ['E0404']);
  // The pub path through a generic works.
  const good = project({ 'lib.ruu': lib, 'main.ruu': 'import lib;\nfn main() {\n  let g = lib::G::new(1, 2);\n  print(to_string(g.x) + " " + to_string(g.show()));\n}\n' });
  assert.deepEqual(errorCodes(good), []);
  assert.deepEqual(run(good), ['1 2']);
});

test('a trait default method stays callable from another module', () => {
  const p = project({
    'lib.ruu': `
pub trait T {
  fn hello(&self) -> int32 { return 11; }
}
pub struct S { pub v: int32 }
impl T for S {}
`,
    'main.ruu': `
import lib;
fn main() {
  let s = lib::S { v: 1 };
  print(to_string(s.hello()));
}
`,
  });
  assert.deepEqual(errorCodes(p), []);
  assert.deepEqual(run(p), ['11']);
});

test('methods of an impl Trait for Type are public through the trait: direct, generic-bound and dyn calls agree', () => {
  const p = project({
    'lib.ruu': `
pub trait Tr { fn req(&self) -> int32; }
pub struct A { pub v: int32 }
impl Tr for A { fn req(&self) -> int32 { return self.v; } }
`,
    'main.ruu': `
import lib;
fn viadyn(x: &dyn lib::Tr) -> int32 { return x.req(); }
fn viagen<T: lib::Tr>(x: &T) -> int32 { return x.req(); }
fn main() {
  let a = lib::A { v: 5 };
  print(to_string(a.req()));
  print(to_string(viagen(&a)));
  print(to_string(viadyn(&a)));
}
`,
  });
  assert.deepEqual(errorCodes(p), []);
  assert.deepEqual(run(p), ['5', '5', '5']);
});

test('a plain non-pub inherent method stays private next to a trait impl on the same type', () => {
  const p = project({
    'lib.ruu': `
pub trait Tr { fn req(&self) -> int32; }
pub struct A { pub v: int32 }
impl A { fn hidden(&self) -> int32 { return 3; } }
impl Tr for A { fn req(&self) -> int32 { return self.hidden(); } }
`,
    'main.ruu': `
import lib;
fn main() {
  let a = lib::A { v: 5 };
  print(to_string(a.req()));
  print(to_string(a.hidden()));
}
`,
  });
  assert.deepEqual(errorCodes(p), ['E0404']);
});
