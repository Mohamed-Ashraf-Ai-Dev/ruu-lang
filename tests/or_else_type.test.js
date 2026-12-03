// core::or_else on an optional has the optional's payload type, so an unannotated binding is
// typed and can be used in arithmetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
import { getBackend } from '../compiler/backend/index.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-orelse-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = [
  'fn half(x: int32) -> ?int32 { if x % 2 == 0 { return x / 2; } return none; }',
  'fn main() {',
  '  let a = core::or_else(half(3), 7);',
  '  print(to_string(a + 1));',
  '  let b = core::or_else(half(8), 7);',
  '  print(to_string(b * 10));',
  '  let c: ?int32 = none;',
  '  let d = core::or_else(c, 40);',
  '  print(to_string(d + 2));',
  '}',
  '',
].join('\n');
const expected = '8\n40\n42\n';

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

test('the fallback must fit the optional payload type', () => {
  const d = checkSource('fn h(x: int32) -> ?int32 { return none; }\nfn main() { let n = core::or_else(h(1), "x"); }').diagnostics.filter((x) => x.severity === 'error');
  assert.equal(d.length, 1);
});

test('an unannotated core::or_else binding is typed on the interpreter and js', () => {
  for (const backend of ['interpreted', 'js']) {
    const r = run(backend);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected, backend);
  }
});

test('or_else on a bare none still checks and runs (interpreter)', () => {
  assert.deepEqual(checkSource('fn main() { print(to_string(core::or_else(none, 7))); }').diagnostics.filter((x) => x.severity === 'error'), []);
});

test('an unannotated core::or_else binding is typed on llvm and wasm', (t) => {
  if (!getBackend('llvm').available().ok) return t.skip('Zig unavailable');
  for (const backend of ['llvm', 'wasm']) {
    const r = run(backend);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected, backend);
  }
});
