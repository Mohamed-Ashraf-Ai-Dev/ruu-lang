// THE RULE THIS FILE ENFORCES:
//
//   tools/check-identity.sh fails a range whose commits do not carry the noreply identity on BOTH
//   the author and the committer column, and it names the override that produced them.
//
// It exists because the rule has been "remembered" twice and lost twice. The second time was a
// `-c user.name/-c user.email` typed onto a commit command: the repository config read correctly the
// whole time, the push went out, the pull request opened, and the run was queued before the CI check
// at ci.yml:312-338 could tell anyone - a fifty-minute gate spent on a head that could not land.
//
// So the check is a script that runs before the push, and this file is its red-proof: a bad commit
// has to be caught, a good one has to pass, and the address the script wants has to be the address
// CI wants, because two homes for one rule drift.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(ROOT, 'tools', 'check-identity.sh');
const WANT = '255666083+Mohamed-Ashraf-Ai-Dev@users.noreply.github.com';

const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
};

// A repository with three commits: a base, one carrying the WRONG identity (the -c override that
// beats the config, exactly as it happened), and one carrying the right one.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'check-identity-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 'Mohamed Ashraf');
  git(dir, 'config', 'user.email', WANT);
  const commit = (file, message, override) => {
    spawnSync('sh', ['-c', `printf '%s' "${message}" > ${file}`], { cwd: dir });
    const args = override
      ? ['-c', `user.name=${override.name}`, '-c', `user.email=${override.email}`, 'commit', '-q', '-am', message]
      : ['commit', '-q', '-am', message];
    git(dir, 'add', file);
    git(dir, ...args);
    return git(dir, 'rev-parse', 'HEAD');
  };
  const base = commit('base.txt', 'base', null);
  const bad = commit('bad.txt', 'bad identity', { name: 'ruu-agent', email: 'agent@ruu.invalid' });
  const good = commit('good.txt', 'good identity', null);
  return { dir, base, bad, good };
}

function run(cwd, range) {
  const args = range === undefined ? [SCRIPT] : [SCRIPT, range];
  const r = spawnSync('sh', args, { cwd, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

test('a commit whose author and committer are not the noreply identity fails, and is named', () => {
  const { dir, base, bad } = fixture();
  try {
    const r = run(dir, `${base}..${bad}`);
    assert.equal(r.status, 1, r.out);
    assert.ok(r.out.includes(bad), `the failing commit is not named: ${r.out}`);
    assert.ok(r.out.includes('author=agent@ruu.invalid'), `the wrong author is not shown: ${r.out}`);
    assert.ok(r.out.includes('committer=agent@ruu.invalid'), `the wrong committer is not shown: ${r.out}`);
    assert.match(r.out, /not landable/);
    assert.match(r.out, /-c user\.name\/-c user\.email beats every config/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one bad commit in a range of three fails the range, not just the range of one', () => {
  const { dir, base } = fixture();
  try {
    const r = run(dir, `${base}..HEAD`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /not landable/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a range whose commits all carry the identity passes and counts them', () => {
  const { dir, good } = fixture();
  try {
    const r = run(dir, `${good}~1..${good}`);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /1 commit\(s\) .* carry the noreply identity on both columns/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the output names where the identity comes from, so an override is the cause shown and not a symptom', () => {
  const { dir, good } = fixture();
  try {
    const r = run(dir, `${good}~1..${good}`);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /user\.email = file:/, `the origin of user.email is not printed: ${r.out}`);
    assert.match(r.out, /GIT_AUTHOR_EMAIL = /);
    assert.match(r.out, /git var GIT_AUTHOR_IDENT = /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a bad invocation is a usage error, not a pass', () => {
  const { dir } = fixture();
  try {
    const none = run(dir);
    assert.equal(none.status, 2, none.out);
    assert.match(none.out, /usage: tools\/check-identity\.sh/);
    const notARange = run(dir, 'HEAD');
    assert.equal(notARange.status, 2, notARange.out);
    assert.match(notARange.out, /is not a range/);
    const missing = run(dir, 'no-such-ref..HEAD');
    assert.equal(missing.status, 2, missing.out);
    assert.match(missing.out, /is not a commit in this repository/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// THE WRAPPER IS THE PUSH PATH, so it gets the same treatment: a good branch goes and the ref reads
// back, a bad one never leaves the machine. Proved against a bare repository in the temp dir rather
// than against origin, because a test that pushes to origin is a test nobody can run twice.
function bareRemote(dir) {
  const remote = mkdtempSync(join(tmpdir(), 'check-identity-remote-'));
  git(remote, 'init', '-q', '--bare');
  return remote;
}

test('the push path sends a good branch and reads the ref back', () => {
  const { dir, good } = fixture();
  const remote = bareRemote(dir);
  try {
    git(dir, 'branch', 'feature-x', good);
    const r = spawnSync('sh', [join(ROOT, 'tools', 'push-branch.sh'), 'feature-x', `--base=${good}~1`, `--remote=${remote}`], { cwd: dir, encoding: 'utf8' });
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 0, out);
    assert.match(out, /ref read back, the push is what was sent/, out);
    const sent = spawnSync('git', ['--git-dir', remote, 'rev-parse', 'refs/heads/feature-x'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(sent, good, `the remote does not hold the commit that was pushed: ${out}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(remote, { recursive: true, force: true });
  }
});

test('the push path refuses a branch that is not the commit checked out', () => {
  // The hole this closes: a push named a branch whose local ref still pointed at the PREVIOUS head,
  // the remote matched that stale ref, and the wrapper printed "the push is what was sent" while the
  // new commit had not left the machine. The ref comparison was true and the claim was false.
  const { dir, base, good } = fixture();
  const remote = bareRemote(dir);
  try {
    git(dir, 'branch', 'feature-stale', base);
    const r = spawnSync('sh', [join(ROOT, 'tools', 'push-branch.sh'), 'feature-stale', `--base=${base}`, `--remote=${remote}`], { cwd: dir, encoding: 'utf8' });
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 1, out);
    assert.match(out, /NOT PUSHED - branch 'feature-stale' is at \w+ but HEAD is \w+/, out);
    const listed = spawnSync('git', ['--git-dir', remote, 'for-each-ref'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(listed, '', `a stale branch name reached the remote: ${listed}`);
    // and the branch the checkout IS on still goes
    const ok = spawnSync('sh', [join(ROOT, 'tools', 'push-branch.sh'), 'master', `--base=${good}~1`, `--remote=${remote}`], { cwd: dir, encoding: 'utf8' });
    assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(remote, { recursive: true, force: true });
  }
});

test('the push path refuses to push a branch whose identity check fails', () => {
  const { dir, base, bad } = fixture();
  const remote = bareRemote(dir);
  try {
    git(dir, 'branch', 'feature-bad', bad);
    const r = spawnSync('sh', [join(ROOT, 'tools', 'push-branch.sh'), 'feature-bad', `--base=${base}`, `--remote=${remote}`], { cwd: dir, encoding: 'utf8' });
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 1, out);
    assert.match(out, /NOT PUSHED/, out);
    const listed = spawnSync('git', ['--git-dir', remote, 'for-each-ref'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(listed, '', `the bad branch reached the remote: ${listed}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(remote, { recursive: true, force: true });
  }
});

test('the script and the CI job want the same address - two homes for one rule drift otherwise', () => {
  const script = readFileSync(SCRIPT, 'utf8');
  const scriptWant = (script.match(/^want='([^']+)'$/m) || [])[1];
  const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const ciWant = (ci.match(/want='([^']+)'/) || [])[1];
  assert.equal(scriptWant, WANT, 'the script does not want the noreply address');
  assert.equal(ciWant, WANT, 'the CI job does not want the noreply address');
  assert.equal(scriptWant, ciWant, 'the script and the CI job disagree about the address');
});
