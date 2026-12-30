// The map and set constructors and readers a program reaches for first, so the common key types do not
// need a closure spelled out at every declaration, and a loop over a map reads a key with its value.
//
// The same program runs on all four backends and the outputs must be identical.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const fixture = join(root, 'tests/fixtures/map/map_ergonomics.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-map-ergo-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const EXPECT = [
  'new_string len 2 a 1 z -1',
  'new_int seven none',
  'entries one=1 two=2 three=3 total 6',
  'point 0,0',
  'from_items 2 has_red true',
  'new_string set 1',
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

test('the interpreter: new_string, new_int, get_or, entries and from_items', () => {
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
