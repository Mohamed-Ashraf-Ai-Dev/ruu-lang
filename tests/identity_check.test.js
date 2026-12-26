// The identity check exists because a commit that cannot land on any pull request cost two gate runs
// and two superseded runs on 26 Dec. A check that lives only in a gate is a check that costs a gate
// every time it fires, so this one is runnable where a branch is cut - and, like every check in this
// repository, it is only worth having if it has been seen to fail. Each case below is one way it can.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, copyFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = new URL('../tools/ci/identity-check.mjs', import.meta.url).pathname;
const WANT = '255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com';

function git(dir, args, env) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

// A commit with a chosen author and committer identity. The tree is the same every time: this check
// reads identities, and a fixture that changed content would be testing something else.
function commit(dir, msg, ae, ce) {
  writeFileSync(join(dir, 'f.txt'), `${msg}\n`, { flag: 'a' });
  git(dir, ['add', 'f.txt']);
  git(dir, ['commit', '-q', '-m', msg], {
    GIT_AUTHOR_NAME: 'Mohamed Ashraf', GIT_AUTHOR_EMAIL: ae,
    GIT_COMMITTER_NAME: 'Mohamed Ashraf', GIT_COMMITTER_EMAIL: ce,
  });
  return git(dir, ['rev-parse', 'HEAD']);
}

function repo(commits) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-identity-'));
  git(dir, ['init', '-q', '-b', 'main']);
  // A base commit, so every case has a parent to range from: the first commit in a repository has
  // none, and <first>~1 is an error rather than an empty range.
  const base = commit(dir, 'base', WANT, WANT);
  const shas = commits.map(([msg, ae, ce]) => commit(dir, msg, ae, ce));
  return { dir, base, shas };
}

function check(dir, args) {
  const r = spawnSync(process.execPath, [script, ...args, '--repo', dir], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('a range whose commits all carry the identity passes and says how many it saw', () => {
  const { dir, base, shas } = repo([
    ['one', WANT, WANT],
    ['two', WANT, WANT],
  ]);
  const r = check(dir, ['--range', `${base}..${shas[1]}`]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /OK - all 2 commits/, r.out);
});

test('an author that is the short noreply form fails and names the sha and the column', () => {
  const short = 'Mohamed-Ashraf-Ai-Dev@users.noreply.github.com';
  const { dir, shas } = repo([
    ['good', WANT, WANT],
    ['bad', short, WANT],
  ]);
  const r = check(dir, ['--range', `${shas[0]}..${shas[1]}`]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /1 of 1 commits/, r.out);
  assert.ok(r.out.includes(shas[1].slice(0, 12)), `the sha must be printed: ${r.out}`);
  assert.match(r.out, /author=Mohamed-Ashraf-Ai-Dev@users\.noreply\.github\.com/, r.out);
  assert.doesNotMatch(r.out, /committer=/, 'the committer column is right, so it must not be blamed');
});

test('a committer that is right on the author and wrong on the committer fails too', () => {
  const { dir, shas } = repo([
    ['good', WANT, WANT],
    ['bad', WANT, 'dev@ruu.local'],
  ]);
  const r = check(dir, ['--range', `${shas[0]}..${shas[1]}`]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /committer=dev@ruu\.local/, r.out);
  assert.doesNotMatch(r.out, /author=/, r.out);
});

test('--head reads the one commit and not its ancestors, so old history cannot red a new push', () => {
  const { dir, base, shas } = repo([
    ['old history', 'dev@ruu.local', 'dev@ruu.local'],
    ['about to be pushed', WANT, WANT],
  ]);
  const head = check(dir, ['--head', shas[1]]);
  assert.equal(head.code, 0, head.out);
  assert.match(head.out, /OK - all 1 commit /, head.out);
  // and the same repository through a range does see the old commit, which is what a PR would carry
  const range = check(dir, ['--range', `${base}..${shas[1]}`]);
  assert.equal(range.code, 1, range.out);
  assert.match(range.out, /1 of 2 commits/, range.out);
});

test('a range that names no commits is a failure, because silence is not a pass', () => {
  const { dir, shas } = repo([['only', WANT, WANT]]);
  const r = check(dir, ['--range', `${shas[0]}..${shas[0]}`]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /names no commits/, r.out);
});

test('a check that could not run is exit 2, which is not the same answer as a clean range', () => {
  const { dir } = repo([['only', WANT, WANT]]);
  const bogus = check(dir, ['--range', 'nosuchref..HEAD']);
  assert.equal(bogus.code, 2, bogus.out);
  assert.match(bogus.out, /git log nosuchref\.\.HEAD failed/, bogus.out);
  // and the distinction that matters: the same non-repository, asked for a range, is exit 2 rather
  // than the exit 0 a reader would take for "nothing to report"
  const notARepo = mkdtempSync(join(tmpdir(), 'ruu-notrepo-'));
  const r = check(notARepo, ['--range', 'HEAD~1..HEAD']);
  assert.equal(r.code, 2, r.out);
  assert.doesNotMatch(r.out, /OK - all/, r.out);
});

test('the hook refuses a ref whose commits do not carry the identity, and allows one that does', () => {
  // The hook is fed the same stdin git feeds it, so its own decision is what is tested: git invokes
  // it with <local ref> <local sha> <remote ref> <remote sha> per ref, and a zero remote sha means
  // the ref is new. Running it directly also keeps this test free of a real remote.
  const hook = new URL('../.githooks/pre-push', import.meta.url).pathname;
  const { dir, base, shas } = repo([
    ['bad', 'Mohamed-Ashraf-Ai-Dev@users.noreply.github.com', WANT],
    ['good', WANT, WANT],
  ]);
  // A real clone has the checker in it, and the hook resolves it from the repository root, so the
  // fixture gets a copy at the same path rather than a second way of finding it.
  mkdirSync(join(dir, 'tools', 'ci'), { recursive: true });
  copyFileSync(script, join(dir, 'tools', 'ci', 'identity-check.mjs'));
  const zero = '0'.repeat(40);
  const runHook = (localSha, remoteSha) =>
    spawnSync('sh', [hook], { cwd: dir, encoding: 'utf8', input: `refs/heads/main ${localSha} refs/heads/main ${remoteSha}\n` });
  const refused = runHook(shas[0], zero);
  assert.notEqual(refused.status, 0, `a bad commit must be refused: ${refused.stdout}${refused.stderr}`);
  assert.match(`${refused.stdout}${refused.stderr}`, /identity-check: FAIL/, 'the hook must say which check refused it');
  assert.match(`${refused.stdout}${refused.stderr}`, /refusing the push of refs\/heads\/main/, 'the hook must say it is refusing the push');
  const allowed = runHook(shas[1], shas[0]);
  assert.equal(allowed.status, 0, `${allowed.stdout}${allowed.stderr}`);
  assert.match(`${allowed.stdout}`, /OK - all 1 commit /, allowed.stdout);
});

test('no range at all is a refusal, not a pass', () => {
  const { dir } = repo([['only', WANT, WANT]]);
  const r = check(dir, []);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /a check with no range is not a pass/, r.out);
});
