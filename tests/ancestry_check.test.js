// A GREEN GATE DOES NOT MEAN THE HEAD CAN LAND, and this is the incident it exists for: #602's gate
// 51794295926 came back SUCCESS at c34a9c36 on 25 Dec and the landing was refused, because the branch
// was cut from 142f4f01, #605 landed on top of that, and main could not reach the head. Nothing was red
// and nothing was wrong with the change; the gate simply never asks whether the head contains main.
//
// The decision is a pure function here so every branch of it can be seen, and the two refusals are
// tested as refusals: an empty landed-file list and an unresolvable base are the cases where a silent
// pass would be worst, because "nothing landed" reads like the safest possible answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from '../tools/ci/ancestry-check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const has = (sha) => spawnSync('git', ['cat-file', '-t', sha], { cwd: root, encoding: 'utf8' }).status === 0;

test('no overlap: the rebase is pure re-contextualisation', () => {
  const d = decide({ landedFiles: ['tools/indep/gen.mjs', 'tools/indep/run.mjs'], branchFiles: ['compiler/backend/llvm.js'], baseAncestor: true });
  assert.equal(d.verdict, 'rebase-safe');
});

test('overlap: the rebase is a resolution, and the files are named', () => {
  const d = decide({ landedFiles: ['compiler/backend/llvm.js', 'docs/ERRORS.md'], branchFiles: ['compiler/backend/llvm.js'], baseAncestor: true });
  assert.equal(d.verdict, 'resolution');
  assert.deepEqual(d.overlap, ['compiler/backend/llvm.js']);
  assert.match(d.why, /delta proof/);
});

test('REFUSES on an empty landed list, because that is the answer that looks safest and means least', () => {
  const d = decide({ landedFiles: [], branchFiles: ['compiler/backend/llvm.js'], baseAncestor: true });
  assert.equal(d.verdict, 'refuse');
  assert.match(d.why, /looks like the safest answer/);
});

test('REFUSES when the merge base could not be found', () => {
  assert.equal(decide({ landedFiles: ['a'], branchFiles: ['b'], baseAncestor: false }).verdict, 'refuse');
});

test('REFUSES when the landed file list could not be read', () => {
  assert.equal(decide({ landedFiles: null, branchFiles: ['b'], baseAncestor: true }).verdict, 'refuse');
});

test('RED on the real incident, naming the files that overlap', { skip: !(has('143e4e15') && has('c34a9c36')) }, () => {
  const r = spawnSync(process.execPath, [join(root, 'tools/ci/ancestry-check.mjs'), '--main', '143e4e15', '--head', 'c34a9c36', '--repo', root], { encoding: 'utf8' });
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /needs the delta proof/);
  assert.match(r.stderr, /compiler\/backend\/llvm\.js/, 'the red names the overlapping files, because that is what decides rebase or resolution');
});

test('GREEN when the head already contains main', { skip: !has('db394747') }, () => {
  const r = spawnSync(process.execPath, [join(root, 'tools/ci/ancestry-check.mjs'), '--main', 'db394747', '--head', 'db394747', '--repo', root], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /already contains/);
});

test('--report prints one landing line for every outcome, because it goes into the landing report', { skip: !(has('143e4e15') && has('c34a9c36')) }, () => {
  const ok = spawnSync(process.execPath, [join(root, 'tools/ci/ancestry-check.mjs'), '--main', 'db394747', '--head', 'db394747', '--repo', root, '--report'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /^landing: OK - /m, 'the contained case prints a landing line too, not only the failing one');
  const bad = spawnSync(process.execPath, [join(root, 'tools/ci/ancestry-check.mjs'), '--main', '143e4e15', '--head', 'c34a9c36', '--repo', root, '--report'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^landing: FAIL - /m);
});
