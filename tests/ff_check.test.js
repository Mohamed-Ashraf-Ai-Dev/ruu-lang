// The fast-forward check read a cached ref once and reported OK for the wrong reason. It now reads the
// live ref or refuses, and these cases prove all three outcomes plus both refusals - including a real
// ls-remote against a bare repository, so the live path is exercised rather than described.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from '../tools/ci/ff-check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ff-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });

test('decide: a missing base refuses rather than guessing', () => {
  assert.equal(decide({ base: null, head: 'abc', ancestor: true }).verdict, 'refuse');
  assert.equal(decide({ base: 'abc', head: null, ancestor: true }).verdict, 'refuse');
  assert.equal(decide({ base: 'a', head: 'b', ancestor: true }).verdict, 'ff');
  assert.equal(decide({ base: 'a', head: 'b', ancestor: false }).verdict, 'not-ff');
});

test('a live ls-remote decides, and a ref that does not exist refuses instead of falling back', () => {
  const remote = join(dir, 'remote.git');
  git(dir, 'init', '-q', '--bare', remote);
  const work = join(dir, 'w');
  git(dir, 'init', '-q', work);
  git(work, 'config', 'user.email', 'a@b.c'); git(work, 'config', 'user.name', 'a');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'one');
  git(work, 'push', '-q', remote, 'HEAD:refs/heads/main');
  const head = git(work, 'rev-parse', 'HEAD').stdout.trim();
  const run = (...a) => spawnSync(process.execPath, [join(root, 'tools/ci/ff-check.mjs'), '--remote', remote, '--repo', work, ...a], { encoding: 'utf8' });

  const ok = run('--head', head);
  assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
  assert.match(ok.stdout, new RegExp(`base ${head} \\(read live from refs/heads/main\\)`), 'the report carries the sha the check actually read');

  git(work, 'commit', '-q', '--allow-empty', '-m', 'two');
  const two = git(work, 'rev-parse', 'HEAD').stdout.trim();
  git(work, 'push', '-q', remote, 'HEAD:refs/heads/main');
  const notFf = run('--head', head);
  assert.equal(notFf.status, 1, `${notFf.stdout}${notFf.stderr}`);
  assert.match(notFf.stderr, /not an ancestor/, 'main moved on, so the older head can no longer fast-forward');
  const stillFf = run('--head', two);
  assert.equal(stillFf.status, 0, stillFf.stderr);
  const bad = run('--base', 'refs/heads/does-not-exist', '--head', two);
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.match(bad.stderr, /REFUSE/);
});
