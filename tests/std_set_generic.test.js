// Set<T>: generic over its element, the same table as the `map` module without the value half. The
// prelude's StrSet is strings only; this is the container a program with its own element type uses.
//
// The same program runs on all four backends and the outputs must be identical: a set that works on the
// interpreter and mis-lays-out a struct element on native is the failure this file exists to catch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const fixture = join(root, 'tests/fixtures/map/set_values.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-set-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const EXPECT = [
  'adds truefalsetrue len 2',
  'has truefalse',
  'removed true len 1 has false',
  'points 2 cap 8',
  'caps 8,8,8,8,8,8,16,16,16,16,16,16,32,32,',
  'difference 2 one three',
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

test('the interpreter: add answers new, growth follows the rule, difference keeps order', () => {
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
