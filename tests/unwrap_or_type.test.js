// core::unwrap_or has the Ok payload type of its Result argument, so a binding without an
// annotation is typed and can be used in arithmetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
import { getBackend } from '../compiler/backend/index.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-unwrapor-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = [
  'fn main() {',
  '  let n = core::unwrap_or(string::parse_int("5"), 0);',
  '  print(to_string(n + 1));',
  '  let m = core::unwrap_or(string::parse_int("x"), 40);',
  '  print(to_string(m + 2));',
  '  let f = core::unwrap_or(string::parse_float("2.5"), 0.0);',
  '  print(to_string(f * 2.0 > 4.5));',
  '  let s = core::unwrap_or(core::ok("hi"), "none");',
  '  print(s + "!");',
  '}',
  '',
].join('\n');
const expected = '6\n42\ntrue\nhi!\n';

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

test('the fallback must fit the Ok payload type', () => {
  const d = checkSource('fn main() { let n = core::unwrap_or(string::parse_int("5"), "x"); }').diagnostics.filter((x) => x.severity === 'error');
  assert.equal(d.length, 1);
});

test('an unannotated core::unwrap_or binding is typed on the interpreter and js', () => {
  for (const backend of ['interpreted', 'js']) {
    const r = run(backend);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected, backend);
  }
});

test('an unannotated core::unwrap_or binding is typed on llvm and wasm', (t) => {
  if (!getBackend('llvm').available().ok) return t.skip('Zig unavailable');
  for (const backend of ['llvm', 'wasm']) {
    const r = run(backend);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected, backend);
  }
});
