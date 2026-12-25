// Map<K, V> over the value and key types a program actually has: a struct value, a Vec value, a struct
// key with the caller's own equality and hash - and the prelude's Map answering in the same program,
// because the generic map is an addition and not a replacement for `collections::map_*`.
//
// The same program runs on all four backends and the four outputs must be identical. A container that
// works on the interpreter and mis-lays-out a struct on native is exactly the failure this file catches.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const fixture = join(root, 'tests/fixtures/map/map_values.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-map-values-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const EXPECT = [
  'corner 3,4',
  'team 2 adam eve',
  'by_point three-four len 2',
  'legacy 1',
  'generic 2',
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

test('the interpreter: struct values, Vec values, a struct key and the prelude Map in one program', () => {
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
