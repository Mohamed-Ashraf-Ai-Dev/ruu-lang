// A CLONE OF A WORKING TREE LOOKS EXACTLY LIKE A CLONE OF THE REPOSITORY, and the only thing that tells
// them apart is the origin URL. On 25 Dec a lane nearly rebased a 21-file patch onto a history 1423
// commits from main because its clones were made from another lane's working tree. These cases are the
// two shapes that cost something: an origin that is a path, and a ref that reads back as something
// other than the hash that was meant to be sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = new URL('../tools/ci/clone-provenance.mjs', import.meta.url).pathname;

function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function cloneWith(url) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-prov-'));
  git(dir, ['init', '-q', '-b', 'main']);
  writeFileSync(join(dir, 'f.txt'), 'x\n');
  git(dir, ['add', 'f.txt']);
  git(dir, ['-c', 'user.name=M', '-c', 'user.email=m@example.invalid', 'commit', '-q', '-m', 'one']);
  git(dir, ['remote', 'add', 'origin', url]);
  return dir;
}

function run(dir, args = []) {
  const r = spawnSync(process.execPath, [script, '--repo', dir, ...args], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('a clone whose origin is a URL passes, and the URL is printed with its credential redacted', () => {
  const dir = cloneWith('https://x-access-token:secret-token-value@github.com/o/r.git');
  const r = run(dir);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /origin of .* is https:\/\/\*\*\*@github\.com\/o\/r\.git/, r.out);
  assert.doesNotMatch(r.out, /secret-token-value/, 'a token in the remote URL must never reach a log line');
});

test('a clone made from another working tree is refused, and says why it matters', () => {
  const dir = cloneWith('/tmp/w1');
  const r = run(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /filesystem path, not a URL/, r.out);
  assert.match(r.out, /origin\/main is that tree's local branch/, r.out);
});

test('a relative origin is refused too, and so is a Windows path', () => {
  assert.equal(run(cloneWith('.')).code, 1);
  assert.equal(run(cloneWith('C:\\work\\w1')).code, 1);
});

test('scp-style git@host:path is a URL and passes', () => {
  assert.equal(run(cloneWith('git@github.com:o/r.git')).code, 0);
});

test('a clone with no origin at all is a failure, not a silent pass', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-prov-'));
  git(dir, ['init', '-q', '-b', 'main']);
  const r = run(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /has no origin/, r.out);
});

test('--verify-ref reads the ref back and passes only when it is the hash that was meant to be sent', () => {
  const dir = cloneWith('git@github.com:o/r.git');
  const sha = git(dir, ['rev-parse', 'HEAD']);
  // The ref mode needs a remote it can read back from, and offline that means the local path - which
  // the origin check refuses by design, so this case asks only about the ref mode.
  git(dir, ['remote', 'add', 'local', dir]);
  const ok = run(dir, ['--verify-ref', 'HEAD', '--expect', sha, '--remote', 'local']);
  assert.match(ok.out, /reads back as/, ok.out);
  const bad = run(dir, ['--verify-ref', 'HEAD', '--expect', '0'.repeat(40), '--remote', 'local']);
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /A fetch that changed nothing looks exactly like a fetch that worked/, bad.out);
});

test('--verify-ref without a hash is a refusal, because a ref compared to a feeling is not a check', () => {
  const dir = cloneWith('git@github.com:o/r.git');
  const r = run(dir, ['--verify-ref', 'HEAD']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /compared to a hash, not to a feeling/, r.out);
});
