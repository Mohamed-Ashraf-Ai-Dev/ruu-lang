// examples/comptime-fnv is the demonstration rather than the evidence: the evidence is
// tests/comptime.test.js, which runs the same program on all four backends. This keeps the example
// itself honest - it runs, and it prints the two published FNV-1a 32-bit vectors, so the directory a
// person opens is the same program the tests assert rather than a copy that drifted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const APP = join(root, 'examples/comptime-fnv/main.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-comptime-fnv-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// FNV-1a 32-bit: "" is 0x811c9dc5 and "foobar" is 0xbf9cf968, both published reference vectors.
const EXPECT = ['2166136261', '3214735720'];

test('the example runs on the interpreter and prints the published vectors', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', APP], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECT);
});

test('the example builds for js and prints the same two numbers', () => {
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', APP, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECT);
});
