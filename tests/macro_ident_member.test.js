// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// An `ident` macro parameter is replaced after `.` and `::` and before `::` (a field, a method call, a
// path segment), while the macro's own temporaries stay hygienic, a non-ident parameter that shares a
// field's name is still left alone, and a struct field key is never replaced.
// Checked on the interpreter, js, llvm and wasm (llvm and wasm skip without zig).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-macroident-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const node = (a) => spawnSync(process.execPath, a, { encoding: 'utf8' });

const src = `struct P { x: int32, y: int32, f: int32 }
macro get(f: ident, o) { o.f }
macro getlit(f, o) { o.f }
macro setf(f: ident, o, v) { o.f = v; }
macro callp(f: ident, v) { math::f(v) }
macro via(m: ident, f: ident, v) { m::f(v) }
macro meth(f: ident, v) { v.f() }
macro both(f: ident, g: ident, o) { let t = o.f; t + o.g }
macro mk(x: ident, v) { P { x: v, y: 2, f: 3 } }
macro swap(a, b) { let t = a; a = b; b = t; }
macro usei(a: ident) { a }
fn main() {
  let p = P { x: 3, y: 4, f: 5 };
  print(to_string(get!(x, p)) + " " + to_string(get!(y, p)) + " " + to_string(get!(f, p)));
  print(to_string(getlit!(7, p)));
  var q = P { x: 0, y: 0, f: 0 };
  setf!(y, q, 9);
  print(to_string(q.y) + " " + to_string(q.x));
  print(to_string(callp!(sign_int, -3)));
  print(to_string(via!(math, sign_int, 5)));
  var v: Vec<int32> = Vec::new();
  v.push(1); v.push(2);
  print(to_string(meth!(len, v)));
  let t = 100;
  print(to_string(both!(x, y, p) + t));
  let k = mk!(zzz, 8);
  print(to_string(k.x) + " " + to_string(k.y) + " " + to_string(k.f));
  var a = 1; var u = 2;
  swap!(a, u);
  print(to_string(a) + " " + to_string(u));
  let x = 42;
  print(to_string(usei!(x)));
}
`;
// getlit!(7, p): a plain parameter named f is not substituted after '.', so it reads the real field f.
const want = '3 4 5\n5\n9 0\n-1\n1\n2\n107\n8 2 3\n2 1\n42\n';

test('interpreter output', () => {
  const file = join(dir, 'm.ruu');
  writeFileSync(file, src);
  const r = node([cli, 'run', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, want);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`${backend} matches`, (t) => {
    const file = join(dir, `m_${backend}.ruu`), out = join(dir, backend);
    writeFileSync(file, src);
    const b = node([cli, 'build', file, `--backend=${backend}`, `--out=${out}`]);
    if (/not available here/.test(b.stderr)) return t.skip(`${backend} needs zig`);
    assert.equal(b.status, 0, b.stderr);
    const r = backend === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : node([join(out, 'program.mjs')]);
    assert.equal(r.stdout, want);
  });
}

test('an ident parameter after a dot needs a single name', () => {
  const file = join(dir, 'bad.ruu');
  writeFileSync(file, 'struct P { x: int32 }\nmacro get(f: ident, o) { o.f }\nfn main() { let p = P { x: 1 }; print(to_string(get!(a + b, p))); }\n');
  const r = node([cli, 'run', file]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /parameter 'f' is used after '\.' or '::' and needs a single name/);
});

test('an ident parameter after ?. needs a single name, and a single name is replaced', () => {
  const file = join(dir, 'bad2.ruu');
  writeFileSync(file, 'struct P { x: int32 }\nmacro get(f: ident, o) { o?.f }\nfn main() { let p = P { x: 1 }; print(to_string(get!(a + b, p))); }\n');
  const r = node([cli, 'run', file]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /parameter 'f' is used after '\.' or '::' and needs a single name/);
});

test('an ident parameter wins over a real member of the same name', () => {
  const file = join(dir, 'coll.ruu');
  writeFileSync(file, 'struct P { x: int32, f: int32 }\nmacro get(f: ident, o) { o.f }\nfn main() { let p = P { x: 3, f: 5 }; print(to_string(get!(x, p))); }\n');
  const r = node([cli, 'run', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '3\n');
});
