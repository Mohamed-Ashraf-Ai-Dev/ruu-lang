// Set algebra: union, intersection and is_subset beside difference, on a string set and an int64 set.
//
// The same program runs on all four backends and the outputs must be identical. Order is part of the
// promise - union keeps a's order then b's new elements - because a program that prints a set is
// entitled to the same line twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const fixture = join(root, 'tests/fixtures/map/set_algebra.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-set-algebra-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const EXPECT = [
  'union 4 one two three four ',
  'intersection 1 two ',
  'difference 2 one three ',
  'subset ab false ba false',
  'self true',
  'empty true any false',
  'ints union 15 intersection 5 p_subset_u true',
];

function runOn(backend) {
  if (backend === 'interpreter') {
    const r = spawnSync(process.execPath, [ruu, 'run', fixture], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout.trim().split('\n');
  }
  const out = join(dir, backend);
  const b = spawnSync(process.execPath, [ruu, 'build', fixture, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const cmd = backend === 'llvm'
    ? [join(out, 'program'), []]
    : [process.execPath, [join(out, 'program.mjs')]];
  const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout.trim().split('\n');
}

test('the interpreter: union, intersection, difference and subset hold their order and their edges', () => {
  assert.deepEqual(runOn('interpreter'), EXPECT);
});

test('the js backend agrees line for line', () => {
  assert.deepEqual(runOn('js'), EXPECT);
});

test('the wasm backend agrees line for line', { timeout: 180000 }, () => {
  assert.deepEqual(runOn('wasm'), EXPECT);
});

const zig = process.env.RUU_ZIG;
test('the llvm backend agrees line for line', { skip: !zig && 'set RUU_ZIG to the zig binary', timeout: 180000 }, () => {
  assert.deepEqual(runOn('llvm'), EXPECT);
});
