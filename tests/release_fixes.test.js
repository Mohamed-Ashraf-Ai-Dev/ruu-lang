// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-relfix-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (args) => spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), ...args], { cwd: dir, encoding: 'utf8' });

test('a source file with a UTF-8 byte order mark runs', () => {
  writeFileSync(join(dir, 'bom.ruu'), '\uFEFFfn main() {\n  print("bom");\n}\n');
  const r = ruu(['run', 'bom.ruu']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'bom\n');
});

test('an unknown backend is a usage error that lists the known ones', () => {
  writeFileSync(join(dir, 'm.ruu'), 'fn main() {\n  print("x");\n}\n');
  const r = ruu(['build', 'm.ruu', '--backend=nope', '--out=o']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown backend 'nope' \(known backends: .*js.*llvm.*wasm/);
  assert.doesNotMatch(r.stderr, /internal error/);
});

test('a line starting with * after a block-like statement is a new statement', () => {
  writeFileSync(join(dir, 'blk.ruu'), 'fn main() {\n  var x: int64 = 0;\n  let c = true;\n  if c { x = 1; }\n  let p = &mut x;\n  *p = 3;\n  print(to_string(x));\n}\n');
  const r = ruu(['run', 'blk.ruu']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '3\n');
});

test('Vec<int32>= parses (split >=)', () => {
  writeFileSync(join(dir, 'ge.ruu'), 'fn main() {\n  let v: Vec<int32>= Vec::new();\n  print(to_string(v.len()));\n}\n');
  const r = ruu(['run', 'ge.ruu']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '0\n');
});

test('a program with many functions runs in linear time (optimizer does not rescan per function)', () => {
  let src = '';
  for (let i = 0; i < 1500; i++) src += `fn f${i}(x: int64) -> int64 { return x + ${i}; }\n`;
  src += 'fn main() {\n  print(to_string(f0(1) + f1499(1)));\n}\n';
  writeFileSync(join(dir, 'many.ruu'), src);
  const t = Date.now();
  const r = ruu(['run', 'many.ruu']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '1501\n');
  assert.ok(Date.now() - t < 30000, `took ${Date.now() - t} ms`);
});

test('library collections cannot be built with a struct literal (it crashed native programs)', () => {
  writeFileSync(join(dir, 'lit.ruu'), 'fn main() {\n  var k: Vec<string> = Vec::new();\n  var v: Vec<string> = Vec::new();\n  let m = StrMap { keys: k, values: v };\n  print(to_string(collections::smap_len(m)));\n}\n');
  const r = ruu(['check', 'lit.ruu']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /E0801.*StrMap is a library collection/);
});

test('returning an alias of a local reference is rejected (E0703)', () => {
  writeFileSync(join(dir, 'alias.ruu'), 'struct H { n: int32 }\nfn keep() -> &H {\n  let h = H { n: 1 };\n  let r = &h;\n  return r;\n}\nfn main() { print(to_string(keep().n)); }\n');
  const r = ruu(['check', 'alias.ruu']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /E0703/);
});

test('every program in conformance/rejected is refused by ruu check', async () => {
  const { readdirSync } = await import('node:fs');
  const d = join(process.cwd(), 'conformance/rejected');
  const files = readdirSync(d).filter((f) => f.endsWith('.ruu'));
  assert.ok(files.length >= 2);
  for (const f of files) {
    const r = ruu(['check', join(d, f)]);
    assert.notEqual(r.status, 0, `${f} must be rejected`);
    assert.match(r.stderr + r.stdout, /E0703/, f);
  }
});

test('a constant whose value depends on itself is a located trap, not an internal error', () => {
  writeFileSync(join(dir, 'cy.ruu'), 'const A: int64 = B + 1;\nconst B: int64 = A + 1;\nfn main() {\n  print(to_string(A));\n}\n');
  const r = ruu(['run', 'cy.ruu']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /constant '[AB]' depends on itself/);
  assert.doesNotMatch(r.stderr, /internal error|Maximum call stack/);
});

test('a constant cycle across module boundaries is a located trap, not an internal error', () => {
  writeFileSync(join(dir, 'cy_a.ruu'), 'import cy_b;\npub const A: int64 = cy_b::B + 1;\nfn main() {\n  print(to_string(A));\n}\n');
  writeFileSync(join(dir, 'cy_b.ruu'), 'import cy_a;\npub const B: int64 = cy_a::A + 1;\n');
  const r = ruu(['run', 'cy_a.ruu']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /constant '[AB]' depends on itself/);
  assert.doesNotMatch(r.stderr, /internal error|Maximum call stack/);
});

test('copy elision sees reads inside string interpolation holes', () => {
  writeFileSync(join(dir, 'hole.ruu'), 'struct P { f: int64 }\nfn main() {\n  var s = P { f: 1 };\n  var t = s;\n  t.f = 9;\n  print("s.f={s.f}");\n}\n');
  const r = ruu(['run', 'hole.ruu']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 's.f=1\n');
});

test('copy elision sees reads inside struct literal fields', () => {
  writeFileSync(join(dir, 'slit.ruu'), 'struct P { f: int64 }\nstruct Q { g: int64 }\nfn main() {\n  var s = P { f: 1 };\n  var t = s;\n  t.f = 9;\n  let q = Q { g: s.f };\n  print(to_string(q.g));\n}\n');
  const r = ruu(['run', 'slit.ruu']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '1\n');
});
