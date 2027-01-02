// THE WRAPPER THAT GUARDS A QUOTED SHA, HELD TO THE TWO REFUSALS IT EXISTS FOR.
//
// tools/ci/read-at.mjs prints the one line a report should quote, and it refuses rather than falling
// back. Two of those refusals are the reason it exists, and until this file nothing exercised either:
// on 1 January 2027 a lane measured 46 refs against a main 28 commits old and called it "at main"
// while the guard that would have caught it sat in the tree, called by nothing. A guard nobody's test
// can red is the same defect as a rule nobody's lane runs.
//
// WHAT IS ASSERTED HERE, and nothing more:
//   1. A clone whose origin is a working tree is refused, with the reason, and no stamp is printed.
//      A clone of a filesystem path answers ancestry about that other tree, so every number taken
//      from it is about the wrong history.
//   2. An --expect that disagrees with the sha the remote advertises is refused, and the message
//      names both shas: the one the ref is and the one that was meant to be sent.
//
// WHAT IS NOT ASSERTED: the silent no-op fetch (a fetch that changes nothing looks exactly like one
// that worked). It could not be reproduced by hand when the tool was written, and a test that
// pretended to cover it would be worse than the gap the CONTRIBUTING paragraph already names.
//
// No network: both clones are built under a temporary directory and the remote is a local bare
// repository reached through a file:// URL, because a test that needs GitHub to pass reds when
// GitHub does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-readat-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const ID = ['-c', 'user.name=read-at test', '-c', 'user.email=test@ruu.invalid'];
const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${a.join(' ')} in ${cwd} failed: ${r.stdout}${r.stderr}`);
  return r.stdout.trim();
};
const commit = (cwd, name) => {
  writeFileSync(join(cwd, name), `${name}\n`);
  git(cwd, ...ID, 'add', '-A');
  git(cwd, ...ID, 'commit', '-q', '-m', name);
  return git(cwd, 'rev-parse', 'HEAD');
};

test('read-at refuses a clone whose origin is a working tree, and prints no stamp', () => {
  const base = dir();
  const src = join(base, 'src');
  mkdirSync(src);
  git(src, 'init', '-q', '-b', 'main');
  commit(src, 'a.txt');

  const clone = join(base, 'clone');
  const c = spawnSync('git', ['clone', '-q', src, clone], { encoding: 'utf8' });
  assert.equal(c.status, 0, `the clone of a local path must build for this test to mean anything: ${c.stderr}`);

  const r = spawnSync(process.execPath, [join(root, 'tools/ci/read-at.mjs'), '--repo', clone], { encoding: 'utf8' });
  assert.equal(r.status, 1, `read-at must exit 1 on a filesystem origin, got ${r.status}: ${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /filesystem path, not a URL/,
    'the refusal has to say what is wrong with the clone, not only that something is');
  assert.match(r.stderr, /local branch and every ancestry answer from it is about the wrong history/,
    'and it has to say why that matters, because the reader is about to quote a number from it');
  assert.doesNotMatch(r.stdout, /= [0-9a-f]{40} \(live/,
    'a refused clone must not print a stamp - the stamp is the line a report quotes');
});

test('clone-provenance refuses an --expect that disagrees with the live sha, and names both', () => {
  const base = dir();
  const bare = join(base, 'remote.git');
  const i = spawnSync('git', ['init', '-q', '--bare', '-b', 'main', bare], { encoding: 'utf8' });
  assert.equal(i.status, 0, `the bare remote must build: ${i.stderr}`);
  const url = `file://${bare}`;

  const seed = join(base, 'seed');
  const c = spawnSync('git', ['clone', '-q', url, seed], { encoding: 'utf8' });
  assert.equal(c.status, 0, `the seed clone must build: ${c.stderr}`);
  const real = commit(seed, 'a.txt');
  git(seed, 'push', '-q', 'origin', 'main');

  const clone = join(base, 'clone');
  const c2 = spawnSync('git', ['clone', '-q', url, clone], { encoding: 'utf8' });
  assert.equal(c2.status, 0, `the second clone must build: ${c2.stderr}`);

  // A sha that is not the one the ref holds, and not a shape the tool can reject as malformed: 40 hex
  // that is a real-looking hash and the wrong one.
  const wrong = '0'.repeat(39) + '1';
  assert.notEqual(wrong, real, 'the test needs a wrong sha that is actually wrong');

  const r = spawnSync(process.execPath, [join(root, 'tools/ci/clone-provenance.mjs'),
    '--repo', clone, '--verify-ref', 'refs/heads/main', '--expect', wrong], { encoding: 'utf8' });
  assert.equal(r.status, 1, `a disagreeing --expect must exit 1, got ${r.status}: ${r.stdout}${r.stderr}`);
  assert.ok(r.stderr.includes(real), `the refusal must name the sha the ref actually is (${real}): ${r.stderr}`);
  assert.ok(r.stderr.includes(wrong), `the refusal must name the sha that was meant to be sent (${wrong}): ${r.stderr}`);
  assert.match(r.stderr, /was meant to be sent/,
    'and it must say which of the two was the intention, or the reader cannot tell a stale clone from a typo');
});


// THE POSITIVE CONTROL, so the refusal above cannot be a tool that always exits 1. Same wrapper, same
// code path, a clone whose origin is a URL and whose ref is what the remote advertises: it stamps, and
// the stamp is the sha the remote holds.
test('the same wrapper stamps a clone that is what it claims', () => {
  const base = dir();
  const bare = join(base, 'remote.git');
  const i = spawnSync('git', ['init', '-q', '--bare', '-b', 'main', bare], { encoding: 'utf8' });
  assert.equal(i.status, 0, `the bare remote must build: ${i.stderr}`);
  const url = `file://${bare}`;
  const seed = join(base, 'seed');
  const c = spawnSync('git', ['clone', '-q', url, seed], { encoding: 'utf8' });
  assert.equal(c.status, 0, `the seed clone must build: ${c.stderr}`);
  const real = commit(seed, 'a.txt');
  git(seed, 'push', '-q', 'origin', 'main');

  const clone = join(base, 'clone');
  const c2 = spawnSync('git', ['clone', '-q', url, clone], { encoding: 'utf8' });
  assert.equal(c2.status, 0, `the second clone must build: ${c2.stderr}`);

  const r = spawnSync(process.execPath, [join(root, 'tools/ci/read-at.mjs'), '--repo', clone], { encoding: 'utf8' });
  assert.equal(r.status, 0, `a clone from a URL must stamp, got ${r.status}: ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, new RegExp(`^main = ${real} \\(live main, \\d{4}-\\d{2}-\\d{2}T`, 'm'),
    `the stamp must carry the sha the remote advertises (${real}) and the moment it was read: ${r.stdout}`);
});
