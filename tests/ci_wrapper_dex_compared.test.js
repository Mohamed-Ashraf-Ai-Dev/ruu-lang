// PRINTED IS COMPARED. The game-bench job printed the APK's classes.dex sha256 and the tree's
// classes.dex sha256 one above the other and compared neither, so a reader saw two numbers and
// assumed something was checking them. The APK builder does refuse to ship a dex its own Java did
// not produce (compiler/backend/apk/build_android.js wrapperDex), and that is exactly why the pair
// was easy to leave unchecked: the guard that makes it always pass lives in another file, so a
// change there would have left two printed numbers looking like a check while checking nothing.
//
// This test runs the step's own shell out of ci.yml against a fake unzip, because a grep for a
// comparison passes on a comparison written the wrong way round or on one whose failure branch
// echoes and exits 0. The property that matters is the exit code: equal digests pass, different
// digests fail, an unreadable digest fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');

// The lines between the section's own echo and the artifact-name comment, dedented out of the
// `run: |` block. Everything there is the code under test; nothing is retyped here, so the test
// cannot drift from the workflow.
function dexComparison() {
  const lines = ci.split('\n');
  const start = lines.findIndex((l) => l.includes('== the wrapper dex'));
  assert.ok(start > 0, 'ci.yml no longer has the wrapper dex section in the game-bench job');
  const end = lines.findIndex((l, i) => i > start && l.includes('# The artifact name carries the sha'));
  assert.ok(end > start, 'the wrapper dex section is not followed by the artifact-name comment');
  const block = lines.slice(start + 1, end).map((l) => l.replace(/^ {10}/, '')).filter((l) => l.trim());
  assert.ok(block.length >= 4, `the wrapper dex section is only ${block.length} line(s): it prints and compares nothing`);
  return block.join('\n');
}

// A temp tree with the two inputs the section reads - the tree's dex and the APK - and a fake
// `unzip` that answers with whatever bytes the test hands it. Nothing here builds an APK.
function run(block, { apkBytes, treeBytes }) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-dex-cmp-'));
  mkdirSync(join(dir, 'compiler/backend/apk/wrapper'), { recursive: true });
  if (treeBytes !== null) writeFileSync(join(dir, 'compiler/backend/apk/wrapper/classes.dex'), treeBytes);
  writeFileSync(join(dir, 'app.apk'), 'not a real zip: the fake unzip below never reads it');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'unzip'), '#!/bin/sh\ncat "$FAKE_DEX"\n');
  chmodSync(join(bin, 'unzip'), 0o755);
  writeFileSync(join(dir, 'apk-dex-bytes'), apkBytes ?? '');
  writeFileSync(join(dir, 'step.sh'), `set -euo pipefail\napk="app.apk"\n${block}\n`);
  return spawnSync('bash', [join(dir, 'step.sh')], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_DEX: join(dir, 'apk-dex-bytes') },
  });
}

test('the same dex in the APK and in the tree passes', () => {
  const r = run(dexComparison(), { apkBytes: 'wrapper dex bytes\n', treeBytes: 'wrapper dex bytes\n' });
  assert.equal(r.status, 0, `the step must pass when the two digests are equal; got ${r.status}\n${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /apk dex {3}[0-9a-f]{64}/, 'the step must still print the APK digest it compared');
  assert.match(r.stdout, /tree dex {2}[0-9a-f]{64}/, 'the step must still print the tree digest it compared');
});

test('an APK carrying a different dex fails the step', () => {
  const r = run(dexComparison(), { apkBytes: 'a dex the phone would run\n', treeBytes: 'the dex this head has\n' });
  assert.equal(r.status, 1, `the step must fail when the APK's dex is not the tree's; got ${r.status}\n${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /::error::the APK carries a wrapper dex that is not the tree's/, 'the failure must name the mismatch rather than only printing two numbers');
});

test('a tree with no dex to compare against fails the step', () => {
  const r = run(dexComparison(), { apkBytes: 'some dex\n', treeBytes: null });
  assert.notEqual(r.status, 0, `the step must fail when the tree's dex cannot be read; got ${r.status}\n${r.stdout}${r.stderr}`);
});
