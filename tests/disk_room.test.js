// Copyright (c) 2026 Mohamed Ashraf; MIT licensed; see LICENSE.
// THE RULE THIS FILE ENFORCES:
//
//   tools/disk-room.sh says how much room is left and how many worktrees are holding it, BEFORE a
//   run starts, and refuses (exit 1) rather than reporting when either number is past its limit.
//   It never proposes removing the primary clone, because that is the repository every worktree's
//   gitdir entry lives inside.
//
// It exists because on 2 January 2027 a machine reached 97% of a 30 GB cap mid-run, the space was
// cleared by deleting the primary clone, and thirteen worktrees became "fatal: not a git
// repository" in one command - taking a commit that existed only locally with them. A number read
// at the start of a run costs a second; the same number discovered at 97% costs whatever is nearest.
//
// The fixture is a real repository with a real linked worktree, so "the primary is never proposed"
// is asserted against a tree that HAS a second worktree to propose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'tools', 'disk-room.sh');

const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
};

// A repository with one commit and one linked worktree: two entries in `git worktree list`, the
// primary first. The second one is what the prune lines are allowed to name.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'disk-room-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 'Mohamed Ashraf');
  git(dir, 'config', 'user.email', '255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com');
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', 'a.txt');
  git(dir, 'commit', '-q', '-m', 'base');
  const wt = join(dir, 'wt');
  git(dir, 'worktree', 'add', '-q', wt);
  return { dir: realpathSync(dir), wt: realpathSync(wt) };
}

const run = (cwd, ...args) => spawnSync('sh', [SCRIPT, ...args], { cwd, encoding: 'utf8' });

test('the report names the room, the worktrees, and passes when both are inside their limits', () => {
  const { dir, wt } = fixture();
  try {
    const r = run(dir, '--need-mb', '0', '--max-worktrees', '99');
    assert.equal(r.status, 0, `expected ok, got ${r.status}: ${r.stderr}`);
    assert.match(r.stdout, /free \d+ MB on this filesystem, need 0 MB/);
    assert.match(r.stdout, /2 worktree\(s\) including the primary/);
    assert.match(r.stdout, /ok\n?$/);
    // Both paths are listed, and the primary is marked as untouchable.
    assert.ok(r.stdout.includes(dir), 'the primary clone must appear in the listing');
    assert.ok(r.stdout.includes(wt), 'the linked worktree must appear in the listing');
    assert.match(r.stdout, /\(primary clone - never removed\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('too many worktrees is a refusal with a non-zero exit, not a warning', () => {
  const { dir } = fixture();
  try {
    const r = run(dir, '--need-mb', '0', '--max-worktrees', '1');
    assert.equal(r.status, 1, 'a limit that is passed must fail the check');
    assert.match(r.stderr, /REFUSE - 2 worktrees is above 1/);
    assert.doesNotMatch(r.stdout, /ok\n?$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('too little free space is a refusal, and it names both numbers', () => {
  const { dir } = fixture();
  try {
    const r = run(dir, '--need-mb', '999999999', '--max-worktrees', '99');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /REFUSE - \d+ MB free is below 999999999 MB/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the primary clone is never proposed for removal', () => {
  const { dir, wt } = fixture();
  try {
    const r = run(dir, '--need-mb', '0', '--max-worktrees', '99');
    const pruneLines = r.stdout.split('\n').filter((l) => l.includes('git worktree remove'));
    assert.ok(pruneLines.length > 0, 'a second worktree must be proposed for pruning');
    assert.ok(!pruneLines.some((l) => l.trim() === `git worktree remove ${dir}`),
      'the primary clone is the repository every worktree points into and must never be proposed');
    assert.ok(pruneLines.some((l) => l.trim() === `git worktree remove ${wt}`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an argument it does not know is a usage error, not a refusal', () => {
  const { dir } = fixture();
  try {
    const r = run(dir, '--nope');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /unknown argument: --nope/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
