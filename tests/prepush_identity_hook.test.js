// THE PRE-PUSH HOOK REFUSES A BRANCH WHOSE COMMITS CARRY THE WRONG IDENTITY.
//
// tools/check-identity.sh is the check and this hook is the caller that makes it run without anyone
// remembering to. The reason it exists is a real branch: on 28 December one arrived on origin
// authored AND committed by a personal address, pushed by a lane rather than handed over as a patch,
// so it never passed through the patch path where the check is run by hand. The CI step names it
// only after a full gate has been spent on a head that cannot land.
//
// So this file is the hook's red-proof, in the shape the other pins use: a bad commit has to be
// refused, a good one has to pass, and a delete has to be left alone. A hook nobody has seen refuse
// anything is a comment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = join(root, 'tools/hooks/pre-push');
const WANT = '255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com';
const ZERO = '0'.repeat(40);
const CLEAN_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: CLEAN_ENV }).trim();

// A clone with an origin, because the hook resolves a new branch against origin/main - the same
// shape a lane's clone has, and the one that produced the branch this hook exists for.
function clone() {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-prepush-'));
  const origin = join(dir, 'origin.git');
  const work = join(dir, 'work');
  execFileSync('git', ['init', '-q', '--bare', origin], { encoding: 'utf8', env: CLEAN_ENV });
  execFileSync('git', ['init', '-q', '-b', 'main', work], { encoding: 'utf8', env: CLEAN_ENV });
  // The hook calls tools/check-identity.sh out of the tree it is pushing from, so the clone has to
  // carry it: a clone without the script would refuse everything, which is the failure this test
  // caught on itself before it was worth anything.
  mkdirSync(join(work, 'tools'), { recursive: true });
  copyFileSync(join(root, 'tools/check-identity.sh'), join(work, 'tools/check-identity.sh'));
  writeFileSync(join(work, 'a.txt'), 'a\n');
  git(work, 'add', '.');
  git(work, '-c', 'user.name=Good', '-c', `user.email=${WANT}`, 'commit', '-q', '-m', 'one');
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'fetch', '-q', 'origin');
  return work;
}

function commit(work, message, email) {
  writeFileSync(join(work, `${message}.txt`), `${message}\n`);
  git(work, 'add', '.');
  git(work, '-c', 'user.name=Whoever', '-c', `user.email=${email}`, 'commit', '-q', '-m', message);
  return git(work, 'rev-parse', 'HEAD');
}

// git gives a hook "<local ref> <local sha> <remote ref> <remote sha>"; an all-zero remote sha means
// the ref does not exist yet, which is what a lane's first push of a branch looks like.
function runHook(work, localSha, remoteSha) {
  const input = `refs/heads/x ${localSha} refs/heads/x ${remoteSha}\n`;
  try {
    const out = execFileSync('sh', [HOOK], { cwd: work, input, encoding: 'utf8', env: CLEAN_ENV, stdio: ['pipe', 'pipe', 'pipe'] });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

test('a new branch authored with a personal address is refused', () => {
  const work = clone();
  try {
    const bad = commit(work, 'bad', 'someone@gmail.com');
    const r = runHook(work, bad, ZERO);
    assert.equal(r.code, 1, `the hook must refuse a personal address in the author column:\n${r.out}`);
    assert.match(r.out, /REFUSED refs\/heads\/x/);
    assert.match(r.out, /someone@gmail\.com/, 'the refusal names the address it found');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('a new branch whose committer column alone is wrong is refused too', () => {
  const work = clone();
  try {
    writeFileSync(join(work, 'b.txt'), 'b\n');
    git(work, 'add', '.');
    // The author is right and the committer is not: the two columns are checked separately, which
    // is the case `-c user.email=` on a commit command produces.
    execFileSync('git', ['-c', 'user.name=Good', '-c', `user.email=${WANT}`, 'commit', '-q', '-m', 'two'], {
      cwd: work, encoding: 'utf8',
      env: { ...CLEAN_ENV, GIT_COMMITTER_NAME: 'Whoever', GIT_COMMITTER_EMAIL: 'someone@gmail.com' },
    });
    const bad = git(work, 'rev-parse', 'HEAD');
    const r = runHook(work, bad, ZERO);
    assert.equal(r.code, 1, `the hook must refuse a wrong committer column:\n${r.out}`);
    assert.match(r.out, /someone@gmail\.com/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('a branch that carries the noreply identity in both columns passes', () => {
  const work = clone();
  try {
    const good = commit(work, 'good', WANT);
    const r = runHook(work, good, ZERO);
    assert.equal(r.code, 0, `a correct branch must not be blocked:\n${r.out}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('a delete is not checked', () => {
  const work = clone();
  try {
    const r = runHook(work, ZERO, git(work, 'rev-parse', 'HEAD'));
    assert.equal(r.code, 0, `deleting a ref has no commits to check:\n${r.out}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

// FAIL CLOSED. A guard that passes when it cannot answer is the thing this repository has spent a
// day removing, so the two ways this hook could be unable to answer get their own cases: no base to
// compare against, and no instrument to compare with.
test('a new branch with no merge-base against origin/main is refused, not waved through', () => {
  const work = clone();
  try {
    // origin/main is what the hook resolves a new ref against. Take it away and the hook has no
    // range it can check - which must be a refusal, because the alternative is a personal address
    // reaching origin on the one push nobody measured.
    git(work, 'update-ref', '-d', 'refs/remotes/origin/main');
    const bad = commit(work, 'bad', 'someone@gmail.com');
    const r = runHook(work, bad, ZERO);
    assert.equal(r.code, 1, `the hook must refuse when it cannot resolve a base:\n${r.out}`);
    assert.match(r.out, /no merge-base|REFUSED/i);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('a clone without check-identity.sh refuses rather than passing', () => {
  const work = clone();
  try {
    rmSync(join(work, 'tools/check-identity.sh'), { force: true });
    const good = commit(work, 'good', WANT);
    const r = runHook(work, good, ZERO);
    assert.equal(r.code, 1, `a missing instrument must refuse the push:\n${r.out}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
