// A `let` in a nested block that shadows an outer name must not change what the outer name
// means after the block, and nested shadows must not collide, on every backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { getBackend } from '../compiler/backend/index.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-shadow-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = [
  'fn f(n: int32) -> int32 {',
  '  let x = n;',
  '  var total = 0;',
  '  if n > 0 {',
  '    let x = x + 100;',
  '    total = total + x;',
  '    {',
  '      let x = x * 2;',
  '      total = total + x;',
  '    }',
  '    total = total + x;',
  '  }',
  '  var i = 0;',
  '  while i < 2 {',
  '    let x = i + 10;',
  '    total = total + x;',
  '    i = i + 1;',
  '  }',
  '  for j in 0..2 {',
  '    let x = j + 20;',
  '    total = total + x;',
  '  }',
  '  let y = match n { 1 => { let x = 5; x + 1 }, _ => x };',
  '  return total + x * 1000 + y;',
  '}',
  'fn g() -> int32 {',
  '  let a = 2;',
  '  { let a = a + 10; print("{a}"); }',
  '  let r = { let a = a * 3; a };',
  '  let h = |k: int32| { let a = k + 1; a };',
  '  return a * 100 + r + h(1);',
  '}',
  'fn main() {',
  '  print("{f(1)}");',
  '  print("{g()}");',
  '}',
  '',
].join('\n');
// f(1): 101 + 202 + 101 + (10 + 11) + (20 + 21) = 466; plus x*1000 = 1000, plus y = 6.
const expected = '1472\n12\n208\n';

function run(backend) {
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  if (backend === 'interpreted') return spawnSync(process.execPath, [cli, 'run', file], { encoding: 'utf8' });
  const out = join(dir, backend);
  const build = spawnSync(process.execPath, [cli, 'build', file, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  return backend === 'llvm'
    ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' })
    : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
}

test('nested-block shadowing on the interpreter and js', () => {
  for (const backend of ['interpreted', 'js']) {
    const r = run(backend);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected, backend);
  }
});

test('nested-block shadowing on llvm and wasm', (t) => {
  if (!getBackend('llvm').available().ok) return t.skip('Zig unavailable');
  for (const backend of ['llvm', 'wasm']) {
    const r = run(backend);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected, backend);
  }
});
