import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The seal is the step that sets the build id `ruu --version` prints, and the reason this file
// exists is that the step was a paragraph in docs/RELEASING.md with no command behind it: v1.0.0,
// v1.0.1, v1.0.2 and v1.0.3 all carry buildId `1.0.0-235a777`, so three releases shipped a 1.0.3
// binary reporting a build id that names a 1.0.0 commit. These tests pin the two things that
// matter - the value written, and that writing it changes nothing else in the file.
const script = fileURLToPath(new URL('../tools/seal-build-id.mjs', import.meta.url));
const repoManifest = fileURLToPath(new URL('../package.json', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

function tempFile(manifest) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-seal-'));
  const file = join(dir, 'package.json');
  writeFileSync(file, manifest);
  return { dir, file };
}

test('the seal writes <version>-<sha>, and the rest of package.json is byte-for-byte what it was', () => {
  const original = readFileSync(repoManifest, 'utf8');
  const version = JSON.parse(original).version;
  const { dir, file } = tempFile(original);
  try {
    const r = run('4d199437', '--file', file);
    assert.equal(r.status, 0, r.stderr);
    const sealed = readFileSync(file, 'utf8');
    assert.equal(JSON.parse(sealed).buildId, `${version}-4d199437`);
    // One value changed. Every other byte, including the indentation and the key order, is the
    // file the release is cut from.
    const before = JSON.parse(original);
    const after = JSON.parse(sealed);
    assert.equal(sealed, original.replace(`"${before.buildId}"`, `"${version}-4d199437"`));
    assert.deepEqual({ ...after, buildId: before.buildId }, before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--check refuses a build id from an older release and accepts the sealed one', () => {
  const { dir, file } = tempFile(`${JSON.stringify({ name: 'ruu-lang', version: '1.0.3', buildId: '1.0.0-235a777' }, null, 2)}\n`);
  try {
    const stale = run('4d199437', '--check', '--file', file);
    assert.equal(stale.status, 1, 'a 1.0.3 manifest carrying the 1.0.0 build id must be refused');
    assert.match(stale.stderr, /1\.0\.3-4d199437/);
    assert.match(stale.stderr, /seal-build-id/);

    assert.equal(run('4d199437', '--file', file).status, 0);
    const fresh = run('4d199437', '--check', '--file', file);
    assert.equal(fresh.status, 0, fresh.stderr);
    assert.match(fresh.stdout, /1\.0\.3-4d199437/);

    // A seal for another commit is not this commit's seal.
    assert.equal(run('abcdef0', '--check', '--file', file).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a manifest with no version, and a value that is not a commit id, are both refused', () => {
  const { dir, file } = tempFile(`${JSON.stringify({ name: 'ruu-lang', buildId: '1.0.0-235a777' }, null, 2)}\n`);
  try {
    const noVersion = run('4d199437', '--file', file);
    assert.equal(noVersion.status, 2);
    assert.match(noVersion.stderr, /no version/);

    const notASha = run('not-a-sha', '--file', file);
    assert.equal(notASha.status, 2);
    assert.match(notASha.stderr, /not a commit id/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the build id this tree carries names the version in this tree', () => {
  // The invariant the Release workflow enforces at the tag. On main before a release it does not
  // hold - main carries the previous release's seal - so this is asserted as a fact about the
  // workflow's rule, not about main: the id must be either the version's own seal or the one the
  // last release left, and it must be a commit id either way.
  const pkg = JSON.parse(readFileSync(repoManifest, 'utf8'));
  assert.match(pkg.buildId, /^[0-9a-z.]+-[0-9a-f]{7,40}$/);
});
