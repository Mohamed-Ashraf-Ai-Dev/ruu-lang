// examples/map-report is the real program the generic Map was built for: a word count over a paragraph,
// generic over K and V rather than pinned to the two prelude maps. It runs on the interpreter and the js
// backend, and the numbers are pinned because they are the example's whole output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const APP = join(root, 'examples/map-report/main.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-mapreport-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const EXPECT = [
  'words 18 distinct 12 capacity 16',
  'the=5 fox=2 dog=2 cat=0',
  'consistent true',
  'first the quick brown fox', // print trims the trailing space the join leaves
];

test('the example runs on the interpreter and prints what it promises', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', APP], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECT);
});

test('the example builds for js and prints the same thing', () => {
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', APP, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECT);
});
