// A closure a callee built belongs to the caller: the binding that takes it frees the environment.
// The proof is the callee's own body - every way out of it hands out a closure it built - so a
// callee that can hand back a parameter is not claimed, and `let h = id(f)` does not free an
// environment f's own frame still owns.
//
// The control is the passthrough: it must emit no helper call at all, because that is the shape
// where a wrong proof is a double free rather than a leak.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function frees(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-caller-free-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, r.stderr);
  const ll = readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
  return (ll.match(/call void @ruu_rt_closure_free\(/g) ?? []).length;
}

test('the caller frees a closure its callee built', () => {
  const n = frees([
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
  assert.equal(n, 1, 'the binding that takes a built closure must free it once');
});

test('a callee that hands back a parameter is not claimed', () => {
  const n = frees([
    'fn id(g: fn() -> uint64) -> fn() -> uint64 { g }',
    'fn main() {',
    '  var v: Vec<int64> = Vec::new();',
    '  var i: int64 = 0;',
    '  while i < 4 { v.push(i); i = i + 1; }',
    '  let f = || { v.len() };',
    '  let h = id(f);',
    '  print("r={h()}");',
    '}',
    '',
  ].join('\n'));
  assert.equal(n, 0, 'freeing an environment the frame still owns would be a double free');
});
