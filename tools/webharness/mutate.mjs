#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// A mutation runner that refuses to report a result it cannot stand behind.
//
// Why this exists: a mutation whose search text does not match the source changes nothing, the suite
// passes, and the pass reads exactly like evidence. That happened four times in one day on this
// module - a check that could not see, reporting a pass. The rule this enforces is that the artifact
// under test is the committed tree, the mutation is proven to have changed the file before the suite
// runs at all, and the file is restored whatever happens.
//
//   node tools/webharness/mutate.mjs \
//     --file compiler/stdruu/physics.ruu \
//     --from 'if dyna && (ba.mask & bb.layer) != 0 && (bb.mask & ba.layer) != 0 {' \
//     --to 'if dyna {' \
//     --run 'node bin/ruu.js run tests/game/physics_platform.ruu'
//
// Options
//   --file PATH        the file to mutate. Must be clean against git: a mutation on an uncommitted
//                      tree proves nothing about the branch.
//   --from TEXT        the text to replace. --from-file PATH reads it from a file instead, for
//                      multi-line blocks that are painful to quote.
//   --to TEXT          the replacement. Omit for an empty replacement (a deletion). --to-file PATH
//                      reads it from a file.
//   --count N          how many occurrences to replace; default 1. A different count than N is a
//                      refusal, not a warning: the source moved and the mutation must be re-read.
//   --run CMD          the command to run afterwards, through the shell, from the repo root.
//   --expect 'TEXT'    optional: require the run output to contain TEXT (a case label). Absent, any
//                      failing case counts as red.
//   --allow-untracked  permit a file git does not track, which is what the tool's own self-test
//                      mutates. A tracked file must still be clean.
//
// Exit codes: 0 red as intended, 1 refused (dirty tree or the text did not match), 2 the mutation
// did not change the file, 3 the suite passed anyway (the mutation proved nothing), 4 the run failed
// to produce output. The file is restored in every one of those cases.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return null;
  return process.argv[i + 1] ?? '';
}

// Restoring before exiting is not tidiness: process.exit does not run a finally block, so a refusal
// that exits from inside the run would leave the file mutated. The self-test found exactly that.
function fail(code, message) {
  restore();
  console.error(message);
  process.exit(code);
}

let original = null;
let restored = false;
function restore() {
  if (restored || original === null) return;
  restored = true;
  // From the bytes read at the start, not from git: an untracked file has no git copy to go back to,
  // and a tracked clean file's HEAD copy is those same bytes.
  writeFileSync(resolve(root, file), original);
}

const file = arg('file');
const run = arg('run');
if (!file) fail(1, 'mutate: --file is required');
if (!run) fail(1, 'mutate: --run is required');

const fromPath = arg('from-file');
const toPath = arg('to-file');
const from = fromPath ? readFileSync(resolve(root, fromPath), 'utf8') : arg('from');
let to = toPath ? readFileSync(resolve(root, toPath), 'utf8') : arg('to');
if (to === null) to = '';
if (from === null || from === '') fail(1, 'mutate: --from (or --from-file) is required and must not be empty');
const want = Number(arg('count') ?? '1');
const expect = arg('expect');

// 1. The artifact under test is the committed tree - for a tracked file. An untracked one is only
// allowed when the caller says so, and it is still restored byte for byte.
const tracked = spawnSync('git', ['ls-files', '--error-unmatch', '--', file], { cwd: root, encoding: 'utf8' });
const allowUntracked = process.argv.includes('--allow-untracked');
if (tracked.status !== 0 && !allowUntracked) {
  fail(1, 'mutate: ' + file + ' is not tracked by git, so there is no committed tree to test against.\n' +
    'Pass --allow-untracked if that is deliberate (the tool self-test does).');
}
const dirty = tracked.status === 0
  ? spawnSync('git', ['status', '--porcelain', '--', file], { cwd: root, encoding: 'utf8' })
  : { status: 0, stdout: '', stderr: '' };
if (dirty.status !== 0) fail(1, 'mutate: git status failed: ' + (dirty.stderr || '').trim());
if ((dirty.stdout || '').trim() !== '') {
  fail(1, 'mutate: ' + file + ' is not clean against git, so a mutation on it proves nothing about the\n' +
    'committed tree. Commit or restore it first.\n' + dirty.stdout.trim());
}

original = readFileSync(resolve(root, file), 'utf8');

// 2. The search text must occur exactly as many times as the caller says it does.
const seen = original.split(from).length - 1;
if (seen !== want) {
  fail(1, 'mutate: the search text occurs ' + seen + ' time(s) in ' + file + ', not ' + want + '.\n' +
    'The source moved; re-read it rather than adjusting --count to make this pass.');
}

// 3. The mutation must be proven to have changed the file before anything runs.
const mutated = original.split(from).join(to);
writeFileSync(resolve(root, file), mutated);
const after = readFileSync(resolve(root, file), 'utf8');

try {
  if (after === original) {
    fail(2, 'mutate: the file is byte-identical after the replacement - nothing was mutated, so a run\n' +
      'would prove nothing. Refusing to run.');
  }
  const diff = spawnSync('git', ['diff', '--stat', '--', file], { cwd: root, encoding: 'utf8' });
  console.log('mutate: ' + file + ' changed (' + (diff.stdout || '').trim() + ')');
  console.log('mutate: sha256 ' + sha256(original) + ' -> ' + sha256(after));
  console.log('mutate: from ' + JSON.stringify(from.slice(0, 90)));
  console.log('mutate: to   ' + JSON.stringify(to.slice(0, 90)));

  const res = spawnSync('sh', ['-c', run], { cwd: root, encoding: 'utf8' });
  const out = (res.stdout || '') + (res.stderr || '');
  if (!out.trim()) fail(4, 'mutate: the run produced no output at all (exit ' + res.status + ')');

  const fails = out.split('\n').filter((l) => /^FAIL /.test(l));
  const totals = out.split('\n').filter((l) => /^FAILS /.test(l));
  for (const line of fails) console.log(line.slice(0, 400));
  for (const line of totals) console.log(line);

  if (fails.length === 0) {
    fail(3, 'mutate: NO FAILING CASE. The file was changed and the suite still passed, so this\n' +
      'mutation is not the mechanism the suite tests - or the case does not exist yet.');
  }
  // Against the failing lines only. The whole output contains every PASS line too, so matching there
  // lets a case that still passes satisfy --expect - which is how a mutation that moved the wrong case
  // reported RED as intended.
  if (expect && !fails.some((l) => l.includes(expect))) {
    fail(3, 'mutate: ' + fails.length + ' case(s) failed but none of them contains ' +
      JSON.stringify(expect) + ', so the wrong case moved.');
  }
  console.log('mutate: RED as intended, ' + fails.length + ' failing case(s)' +
    (expect ? ', including ' + JSON.stringify(expect) : ''));
  restore();
  process.exit(0);
} finally {
  restore();
}
