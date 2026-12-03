import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// reflect::variant_name names the variant an enum value holds, the same on every backend.
const dir = mkdtempSync(join(tmpdir(), 'ruu-reflect-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const run = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: process.env });

const OK = `
enum Shape { Dot, Line(int64), Box(int64, int64) }
fn name_of(s: Shape) -> string { return reflect::variant_name(s); }
fn main() {
  let a = Shape::Dot;
  io::print(name_of(a) + "," + name_of(Shape::Line(2)) + "," + name_of(Shape::Box(1, 2)));
  let r: Result<int64> = core::ok(1);
  io::print("," + reflect::variant_name(r));
}
`;
const BAD = 'fn main() { io::print(reflect::variant_name(5)); }\n';

test('interpreter names the variant', () => {
  const f = join(dir, 'ok.ruu'); writeFileSync(f, OK);
  const r = run(['run', f]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'Dot,Line,Box,Ok');
});

test('a non-enum argument is std::bad_arg in the interpreter and js', () => {
  const f = join(dir, 'bad.ruu'); writeFileSync(f, BAD);
  const r = run(['run', f]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /std::bad_arg/);
  const o = join(dir, 'badjs');
  assert.equal(run(['build', '--backend=js', `--out=${o}`, f]).status, 0);
  const j = spawnSync(process.execPath, [join(o, 'program.mjs')], { encoding: 'utf8' });
  assert.notEqual(j.status, 0);
  assert.match(j.stderr, /needs an enum value/);
});

test('js output is identical to the interpreter', () => {
  const f = join(dir, 'ok2.ruu'); writeFileSync(f, OK);
  const o = join(dir, 'okjs');
  assert.equal(run(['build', '--backend=js', `--out=${o}`, f]).status, 0);
  const j = spawnSync(process.execPath, [join(o, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(j.stdout, 'Dot,Line,Box,Ok');
});

test('llvm and wasm refuse a non-enum argument at build time', { skip: !process.env.RUU_ZIG }, () => {
  const f = join(dir, 'bad2.ruu'); writeFileSync(f, BAD);
  for (const b of ['llvm', 'wasm']) {
    const r = run(['build', `--backend=${b}`, `--out=${join(dir, 'x' + b)}`, f]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /static type is an enum/);
  }
});

test('llvm and wasm match the interpreter', { skip: !process.env.RUU_ZIG }, () => {
  const f = join(dir, 'ok3.ruu'); writeFileSync(f, OK);
  for (const b of ['llvm', 'wasm']) {
    const o = join(dir, 'y' + b);
    const br = run(['build', `--backend=${b}`, `--out=${o}`, f]);
    assert.equal(br.status, 0, br.stderr + br.stdout);
    const p = b === 'llvm' ? spawnSync(join(o, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(o, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(p.stdout, 'Dot,Line,Box,Ok');
  }
});

// field_names: declaration order, not the order the literal wrote them in.
const FIELDS = `
struct P { z: int64, a: string, m: bool }
struct Pair<T> { second: T, first: T }
struct E { }
fn show(v: Vec<string>) {
  var i: uint64 = 0;
  while i < collections::len(&v) { io::print(v[i] + " "); i = i + 1; }
  io::print("|");
}
fn main() {
  show(reflect::field_names(P { m: true, a: "x", z: 1 }));
  show(reflect::field_names(Pair { first: 1, second: 2 }));
  show(reflect::field_names(E { }));
}
`;
const WANT = 'z a m |second first |';
test('field_names gives declaration order in the interpreter', () => {
  const f = join(dir, 'f1.ruu'); writeFileSync(f, FIELDS);
  const r = run(['run', f]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, WANT + '|');
});
test('field_names: js, llvm and wasm match the interpreter', { skip: !process.env.RUU_ZIG }, () => {
  const f = join(dir, 'f2.ruu'); writeFileSync(f, FIELDS);
  for (const b of ['js', 'llvm', 'wasm']) {
    const o = join(dir, 'fz' + b);
    const br = run(['build', `--backend=${b}`, `--out=${o}`, f]);
    assert.equal(br.status, 0, br.stderr + br.stdout);
    const p = b === 'llvm' ? spawnSync(join(o, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(o, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(p.stdout, WANT + '|', b);
  }
});
test('field_names of a non-struct: bad_arg in the interpreter, refused at build time in llvm and wasm', { skip: !process.env.RUU_ZIG }, () => {
  const f = join(dir, 'f3.ruu'); writeFileSync(f, 'fn main() { let v = reflect::field_names(5); io::print(to_string(collections::len(&v))); }\n');
  const r = run(['run', f]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /std::bad_arg/);
  for (const b of ['llvm', 'wasm']) {
    const x = run(['build', `--backend=${b}`, `--out=${join(dir, 'fy' + b)}`, f]);
    assert.notEqual(x.status, 0);
    assert.match(x.stderr + x.stdout, /static type is a struct/);
  }
});
