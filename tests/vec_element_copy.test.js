// Reading an element out of a Vec copies it; it never moves it and never hands out the container's
// own storage. This is the fixture for the defect that shipped for two hours today: the checker
// refused `let w = v[0]` for a buffer-owning element (E0704, 5d91c81) while accepting `v.get(0)`,
// which on llvm aliased the element, so `f.xs.set(0, 99)` through the result changed the container.
// Interpreter, llvm and js must print the same four numbers here: a program that prints 99 on one
// backend and 1 on another is the worst thing this language can do, because the user blames their
// own logic. The borrow case at the end is the other half of the fix: the copy belongs at the
// consumer, not at the index emission, or `&v[0]` would read through a copy and swallow writes.
//
// The sqlite check is the third part: `let first: ?Row = rows[0]` in compiler/stdruu/sqlite.ruu is
// the line the refusal broke, and a type check of that module needs no vendored archive, so it can
// run in the fast set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkSource } from '../compiler/semantic/checker.js';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const dir = mkdtempSync(join(tmpdir(), 'ruu-vec-element-copy-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 170000, maxBuffer: 1 << 28 });

// The container keeps its element; the binding gets its own buffer. 99 and 1 say the write through
// the copy did not reach the Vec, and the same shape is run through both spellings.
const SRC = `struct R { xs: Vec<int32> }
fn main() {
  var v: Vec<R> = Vec::new();
  v.push(R { xs: Vec::from([1, 2, 3]) });
  var byIndex: R = v[0];
  byIndex.xs.set(0, 99);
  print(to_string(byIndex.xs[0]));
  print(to_string(v[0].xs[0]));
  var byGet: R = v.get(0) ?? R { xs: Vec::new() };
  byGet.xs.set(0, 98);
  print(to_string(byGet.xs[0]));
  print(to_string(v[0].xs[0]));
}
`;
const WANT = '99\n1\n98\n1\n';

// A borrow is not a copy: the write through `&mut v[0]` has to reach the container, and a read in a
// `for x in &v` loop sees it.
const BORROW = `struct R { xs: Vec<int32> }
fn main() {
  var v: Vec<R> = Vec::new();
  v.push(R { xs: Vec::from([1, 2, 3]) });
  let r: &mut R = &mut v[0];
  r.xs.set(0, 55);
  print(to_string(v[0].xs[0]));
  var total: int32 = 0;
  for x in &v {
    total = total + x.xs[0];
  }
  print(to_string(total));
}
`;
const BORROW_WANT = '55\n55\n';

function runBackend(name, backend, src, want) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  if (backend === 'interp') {
    const r = ruu('run', file);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, want, 'interpreter');
    return;
  }
  const out = join(dir, `${name}-${backend}`);
  const b = ruu('build', file, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  const r = backend === 'js'
    ? spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 30000 })
    : spawnSync(join(out, 'program'), { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, want, backend);
}

test('an element read out of a Vec is a copy: interpreter', () => {
  runBackend('elem', 'interp', SRC, WANT);
});

test('an element read out of a Vec is a copy: js', () => {
  runBackend('elem', 'js', SRC, WANT);
});

test('an element read out of a Vec is a copy: llvm', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  runBackend('elem', 'llvm', SRC, WANT);
});

test('a borrow of an element writes through: interpreter, js, llvm', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  runBackend('borrow', 'interp', BORROW, BORROW_WANT);
  runBackend('borrow', 'js', BORROW, BORROW_WANT);
  runBackend('borrow', 'llvm', BORROW, BORROW_WANT);
});

test('the checker accepts an element read for a buffer-owning element', () => {
  const codes = (body) => checkSource(`struct Row { names: Vec<string>, vals: Vec<int32> }\n${body}`)
    .diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
  // the sqlite shape: a value binding of an element out of a Vec, and the ?Row form
  assert.deepEqual(codes('fn q(rows: &Vec<Row>) -> ?Row { if rows.len() == 0 { return none; } let first: ?Row = rows[0]; return first; }'), []);
  assert.deepEqual(codes('fn q(rows: &Vec<Row>) -> ?Row { if rows.len() == 0 { return none; } let first: ?Row = rows.get(0); return first; }'), []);
  // borrowing and taking are still the cheap and the moving ways
  assert.deepEqual(codes('fn q(rows: &Vec<Row>) -> uint64 { let r: &Row = &rows[0]; return r.names.len(); }'), []);
  assert.deepEqual(codes('fn q(rows: &mut Vec<Row>) -> Row { return rows.remove(0); }'), []);
});

test('import sqlite; type checks: the line the element-move refusal broke', () => {
  const r = ruu('check', 'compiler/stdruu/sqlite.ruu', '--module-root=compiler/stdruu');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trim(), '');
});
