// The ownership bit on a closure environment: bit 1 of the flags word says the environment owns its
// cells, which is what lets a drop site free them without freeing a block the declaring frame still
// reads. It may only be set where the value leaves the frame - the block's tail expression or the
// operand of a return.
//
// The bit is the dangerous half of the layout, so the control that matters is the negative one: a
// closure that does not leave its frame must keep the flags word at 1 even when it is not only
// called, because those are the shapes where a wrong bit becomes a double free.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

// Every flags word the program stores, as integers.
function flags(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-escape-flag-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, r.stderr);
  const ll = readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
  return [...ll.matchAll(/store i64 (\d+), ptr/g)].map((m) => Number(m[1]));
}

const owned = (v) => (v & 1) === 1 && (v & 2) === 2;

test('an escaping closure carries the owns-cells bit and its cell count', () => {
  const f = flags([
    'fn make() -> fn() -> uint64 {',
    '  var v: Vec<int64> = Vec::new();',
    '  var i: int64 = 0;',
    '  while i < 4 { v.push(i); i = i + 1; }',
    '  let f = || { v.len() };',
    '  f',
    '}',
    'fn main() {',
    '  let g = make();',
    '  print("r={g()}");',
    '}',
    '',
  ].join('\n'));
  // One capture: bit 0 is-closure, bit 1 owns-cells, one cell above them = 1 | 2 | 4 = 7.
  assert.ok(f.includes(7), `expected a flags word of 7 for one owned cell, got ${JSON.stringify(f)}`);
});

test('a closure that does not leave its frame keeps the owns-cells bit clear', () => {
  // Not only called - passed to a function that calls it - and it still does not escape, which is
  // exactly the shape where setting the bit would free a cell the frame frees too.
  const f = flags([
    'fn apply(g: fn() -> uint64) -> uint64 { g() }',
    'fn main() {',
    '  var v: Vec<int64> = Vec::new();',
    '  var i: int64 = 0;',
    '  while i < 4 { v.push(i); i = i + 1; }',
    '  let f = || { v.len() };',
    '  print("r={apply(f)}");',
    '}',
    '',
  ].join('\n'));
  assert.ok(!f.some(owned), `no flags word may carry the owns-cells bit here, got ${JSON.stringify(f)}`);
});
