// What a cell holds decides how it is freed: a scalar cell is just the cell, a cell holding a Vec
// needs the Vec's own walk, and a Vec of structs needs the element walk too. The kind travels in its
// own word, not packed into the flags, because a wrong kind read here is a crash in a free path and
// not a leak.
//
// The guard is the scalar case: no kind table at all, so nothing ever reaches inside that cell.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function ir(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-cell-kinds-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
}

const kindsOf = (ll) => {
  const m = ll.match(/@\.clokinds\.\d+ = private unnamed_addr constant \[(\d+) x i64\] \[([^\]]*)\]/);
  return m ? m[2].split(',').map((x) => Number(x.trim().replace('i64 ', ''))) : null;
};

test('a captured Vec gets a kind table that says so', () => {
  const k = kindsOf(ir([
    'fn make() -> fn() -> uint64 {',
    '  var v: Vec<int64> = Vec::new();',
    '  var i: int64 = 0;',
    '  while i < 4 { v.push(i); i = i + 1; }',
    '  let f = || { v.len() };',
    '  f',
    '}',
    'fn main() { let g = make(); print("r={g()}"); }',
    '',
  ].join('\n')));
  assert.deepEqual(k, [1], 'one cell holding a Vec the plain walk frees');
});

test('a captured Vec of structs asks for the element walk', () => {
  const k = kindsOf(ir([
    'struct P { a: int64 }',
    'fn make() -> fn() -> uint64 {',
    '  var v: Vec<P> = Vec::new();',
    '  v.push(P { a: 1 });',
    '  let f = || { v.len() };',
    '  f',
    '}',
    'fn main() { let g = make(); print("r={g()}"); }',
    '',
  ].join('\n')));
  assert.deepEqual(k, [2], 'the element blocks need their own walk');
});

test('a captured scalar gets no kind table, so nothing reaches inside the cell', () => {
  const k = kindsOf(ir([
    'fn make() -> fn() -> uint64 {',
    '  var n: int64 = 7;',
    '  let f = || { n as uint64 };',
    '  f',
    '}',
    'fn main() { let g = make(); print("r={g()}"); }',
    '',
  ].join('\n')));
  assert.equal(k, null, 'a scalar cell must not get a walk');
});
