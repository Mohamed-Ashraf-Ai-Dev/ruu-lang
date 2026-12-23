// tools/mergecheck.sh answers "does this branch merge cleanly onto that base" and it has to be able
// to say "I could not check" as well as yes and no. The reason is in the tool's header: this box has
// git 2.34.1, where `git merge-tree --write-tree` does not exist, so a check written against that
// flag exits 128, prints nothing, and the empty output reads as "zero conflicts" - three branches
// were reported clean that way in one session. These cases are the three outcomes plus the two ways
// a caller can get the invocation wrong.
//
// The fixtures are built here rather than taken from this repository's history: a test that depends
// on a branch name is a test that goes red when the branch lands, and this one has to stay true
// whatever the tree looks like.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = join(root, 'tools', 'mergecheck.sh');
const dir = mkdtempSync(join(tmpdir(), 'ruu-mergecheck-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const repo = join(dir, 'repo');
mkdirSync(repo);
const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', ...args], { cwd: repo, encoding: 'utf8' });
const out = (r) => `${r.stdout ?? ''}${r.stderr ?? ''}`;
const sh = (r, what) => { assert.equal(r.status, 0, `${what}: ${out(r)}`); return (r.stdout ?? '').trim(); };

sh(git('init', '-q', '-b', 'main'), 'init');
writeFileSync(join(repo, 'f.txt'), 'base\n');
sh(git('add', 'f.txt'), 'add f');
sh(git('commit', '-q', '-m', 'base'), 'commit base');
const base = sh(git('rev-parse', 'HEAD'), 'base sha');

sh(git('checkout', '-q', '-b', 'conflicting'), 'checkout conflicting');
writeFileSync(join(repo, 'f.txt'), 'the other side\n');
sh(git('commit', '-q', '-am', 'conflicting side'), 'commit conflicting');
const conflicting = sh(git('rev-parse', 'HEAD'), 'conflicting sha');

sh(git('checkout', '-q', 'main'), 'back to main');
writeFileSync(join(repo, 'f.txt'), 'this side\n');
sh(git('commit', '-q', '-am', 'main side'), 'commit main');
const main = sh(git('rev-parse', 'HEAD'), 'main sha');

sh(git('checkout', '-q', '-b', 'clean', 'main'), 'checkout clean');
writeFileSync(join(repo, 'g.txt'), 'a file only this branch has\n');
sh(git('add', 'g.txt'), 'add g');
sh(git('commit', '-q', '-m', 'clean side'), 'commit clean');
const clean = sh(git('rev-parse', 'HEAD'), 'clean sha');
sh(git('checkout', '-q', 'main'), 'back to main again');

const check = (...args) => spawnSync('sh', [TOOL, ...args, '--repo', repo], { cwd: root, encoding: 'utf8' });

test('a branch that conflicts says CONFLICT and names the file', () => {
  const r = check(main, conflicting);
  assert.equal(r.status, 2, `expected exit 2 for a conflicting branch, got ${r.status}: ${out(r)}`);
  assert.match(r.stdout, /^CONFLICT: 1 file\(s\): f\.txt$/m, `the conflict is not named:\n${r.stdout}`);
});

test('a branch that merges says CLEAN and names what it would stage', () => {
  const r = check(main, clean);
  assert.equal(r.status, 0, `expected exit 0 for a clean branch, got ${r.status}: ${out(r)}`);
  assert.match(r.stdout, /^CLEAN: /, `no CLEAN line:\n${r.stdout}`);
  assert.match(r.stdout, /g\.txt/, `the CLEAN line does not name the file the merge would bring in:\n${r.stdout}`);
});

test('a sha that does not exist is NO VERDICT, not CLEAN and not a conflict', () => {
  const r = check(main, '0'.repeat(40));
  assert.equal(r.status, 3, `expected exit 3 when the merge cannot be performed, got ${r.status}: ${out(r)}`);
  assert.match(r.stdout, /^NO VERDICT: /, `an unperformable merge must not report a verdict:\n${r.stdout}`);
  assert.doesNotMatch(r.stdout, /^CLEAN/m, `an unperformable merge reported CLEAN:\n${r.stdout}`);
});

test('a base that does not exist is NO VERDICT too', () => {
  const r = check('1'.repeat(40), clean);
  assert.equal(r.status, 3, `expected exit 3 for an unknown base, got ${r.status}: ${out(r)}`);
  assert.match(r.stdout, /^NO VERDICT: /, `an unknown base must not report a verdict:\n${r.stdout}`);
});

test('a bad invocation is a usage error, not a verdict', () => {
  const r = check(main);
  assert.equal(r.status, 64, `expected exit 64 with one argument, got ${r.status}: ${out(r)}`);
  assert.match(out(r), /usage: tools\/mergecheck\.sh/, `no usage line:\n${out(r)}`);
});

test('the check leaves no worktree behind in the repository it looked at', () => {
  const before = sh(git('worktree', 'list', '--porcelain'), 'worktree list').split('\n').filter((l) => l.startsWith('worktree ')).length;
  check(main, clean);
  check(main, conflicting);
  const after = sh(git('worktree', 'list', '--porcelain'), 'worktree list').split('\n').filter((l) => l.startsWith('worktree ')).length;
  assert.equal(after, before, `mergecheck left a worktree registered in the repository it checked: ${before} before, ${after} after`);
});
